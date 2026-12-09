'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  FileCheck, 
  Plus, 
  Folder, 
  FolderOpen, 
  FileText, 
  ChevronRight, 
  ChevronDown, 
  ArrowLeft, 
  ArrowUp, 
  ArrowDown, 
  Trash2, 
  CheckSquare, 
  Square, 
  Users, 
  Clock, 
  Calendar, 
  Eye, 
  Sparkles, 
  Loader2, 
  Check, 
  AlertCircle, 
  Search,
  ExternalLink,
  Edit2,
  Layers,
  ArrowRight,
  ArrowUpDown,
  ShieldAlert,
  RotateCcw,
  RotateCw,
  BookOpen,
  Filter,
  Lock,
  Unlock,
  Camera,
  Printer,
  Download,
  Bell,
  Star,
  BarChart3,
  SlidersHorizontal,
  RefreshCw,
  FolderKanban,
  BookmarkPlus,
  Edit3,
  Calculator,
  History
} from 'lucide-react';
import MathKeypad, { MathFormulaPreview } from '@/components/MathKeypad';
import { ExamPaper, ExamQuestion, ExamSubQuestion, StudentOverrideConfig } from '@/app/api/test2/exam/route';
import { supabase } from '@/lib/supabase';
import { TestCategory, TestBankItem } from '@/app/api/test2/bank/route';
import { TwinStoreData, TwinQuestionItem } from '@/lib/twinTypes';
import ExamBundleTab from './ExamBundleTab';
import RealtimeProctorTab from './RealtimeProctorTab';
import DescriptiveGradingModal from './DescriptiveGradingModal';
import QuestionDiffModal from './QuestionDiffModal';
import ExamPrintModal from './ExamPrintModal';
import { downloadExamAsPdf } from '@/lib/examPdfGenerator';
import LiveExamMonitoringModal from './LiveExamMonitoringModal';
import TeacherBatchGradingModal from './TeacherBatchGradingModal';
import FilterChipBadge from './FilterChipBadge';
import FilterChipStudioModal from './FilterChipStudioModal';
import FilterPresetModal from './FilterPresetModal';
import BatchAssignModal from './BatchAssignModal';
import BatchFilterChipModal from './BatchFilterChipModal';
import ScoreTemplateModal from './ScoreTemplateModal';
import TreasureDetailModal from './TreasureDetailModal';
import ExamResetModal, { ExamResetApiResult, ExamResetTarget } from './ExamResetModal';
import ExamChoicesEditModal from './ExamChoicesEditModal';
import ChoiceTextRenderer from '@/components/ChoiceTextRenderer';
import { CIRCLED_NUMBERS, generateChoicesFromShortAnswer } from '@/lib/choiceGenerator';
import { detectSubQuestions, detectQuestionType, normalizeCircledNumber, extractSourceFileName } from '@/lib/clientQuestionParser';
import { isPersonalOnlyExam } from '@/lib/personalExamLock';
import {
  TreasureConfig,
  TreasureTemplate,
  DEFAULT_TREASURE_TEMPLATES,
  calculateRoundDuration,
  calculateInstallmentRoundDuration,
  getInstallmentScaledBaseMin,
  buildInstallmentPlan,
  getInstallmentTotalRounds,
  getInstallmentSubmissionSummary,
  getEffectiveWrongQuestionsForExam,
  TimeAttackMode,
  InstallmentRecallMode,
  InstallmentRecallTwinMode,
  InstallmentUnlockMode,
  parseExamRoundAndBaseTitle
} from './treasureTypes';
import StudentPerformanceModal from '../studentmanager/StudentPerformanceModal';
import { ExamFilterChip, FilterPreset } from '@/app/api/test2/filter-chips/route';

interface Student {
  id: string;
  name: string;
  grade: string;
}

const GRADES = ['ALL', '중1', '중2', '중3', '고1', '고2', '고3'];

// 자연어 및 소수점/숫자 스마트 정렬 헬퍼 (5.1 vs 5.2 vs 5.10 완벽 지원)
export function compareNatural(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

// 폴더명에서 회차 번호 추출 (예: "10차", "1차", "3차(공수2A 중간대비)" -> 10, 1, 3)
export function parseRoundNumber(folderName?: string | null): number {
  if (!folderName) return 999999;
  const chaMatch = folderName.match(/(\d+)\s*차/);
  if (chaMatch) return parseInt(chaMatch[1], 10);
  const hoeMatch = folderName.match(/(\d+)\s*회/);
  if (hoeMatch) return parseInt(hoeMatch[1], 10);
  const jeMatch = folderName.match(/제\s*(\d+)/);
  if (jeMatch) return parseInt(jeMatch[1], 10);
  const generalMatch = folderName.match(/\d+/);
  if (generalMatch) return parseInt(generalMatch[0], 10);
  return 999999;
}

// 문항 번호 추출 (예: "0001.html" -> 1)
export function parseQuestionNumber(file: { question_number?: number | null; name: string }): number {
  if (typeof file.question_number === 'number' && !isNaN(file.question_number)) {
    return file.question_number;
  }
  const clean = file.name.replace(/\.[^/.]+$/, "");
  const m = clean.match(/(\d+)(?!.*\d)/);
  if (m) {
    return parseInt(m[1], 10);
  }
  return 999999;
}

export default function ExamManagerMain({ onNavigate }: { onNavigate?: (menu: string) => void } = {}) {
  const [activeTab, setActiveTab] = useState<'list' | 'create' | 'bundle' | 'proctor'>('list');
  const [isGradingModalOpen, setIsGradingModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  // 시험지 목록
  const [exams, setExams] = useState<ExamPaper[]>([]);
  // 학생 목록
  const [students, setStudents] = useState<Student[]>([]);

  // 🌟 시험 DB 상태 (테스트자료 관리에서 구축된 카테고리 및 문항들)
  const [bankGradeFilter, setBankGradeFilter] = useState('고1');
  const [bankCategories, setBankCategories] = useState<TestCategory[]>([]);
  const [bankItems, setBankItems] = useState<TestBankItem[]>([]);
  const [loadingBank, setLoadingBank] = useState(false);
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());

  // 🌟 좌측 시험 DB 스마트 필터 상태 (번호 구간, 홀/짝수, 소단원 폴더 아코디언)
  const [qNumStart, setQNumStart] = useState<string>('');
  const [qNumEnd, setQNumEnd] = useState<string>('');
  const [qNumPreset, setQNumPreset] = useState<'all' | '1-5' | '6-10' | 'odd' | 'even'>('all');
  const [isFilterActive, setIsFilterActive] = useState<boolean>(false);
  const [subFolderExpandState, setSubFolderExpandState] = useState<Record<string, boolean>>({});

  // ── 시험지 생성 폼 상태 ──
  const [examTitle, setExamTitle] = useState('');
  const [examGrade, setExamGrade] = useState('고1');
  const [examDuration, setExamDuration] = useState(50);
  const [isNoTimeLimit, setIsNoTimeLimit] = useState(false);
  const [isTreasureExam, setIsTreasureExam] = useState(false);

  // ── [신규] 화면 이탈 방지(잠금) 및 풀이 인증샷 기본값 & 디폴트 기억 상태 ──
  const [examEnableLockdown, setExamEnableLockdown] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('eduest_pref_lockdown') === 'true';
    }
    return false; // 기본 OFF (자율 응시)
  });
  const [examRequireProof, setExamRequireProof] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('eduest_pref_proof') === 'true';
    }
    return false; // 기본 OFF
  });
  const [rememberPreference, setRememberPreference] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('eduest_pref_remember');
      return saved === null ? true : saved === 'true';
    }
    return true; // 기본값 기억 활성화
  });

  const handleUpdateLockdownPref = (newVal: boolean) => {
    setExamEnableLockdown(newVal);
    if (rememberPreference && typeof window !== 'undefined') {
      localStorage.setItem('eduest_pref_lockdown', String(newVal));
    }
  };

  const handleUpdateProofPref = (newVal: boolean) => {
    setExamRequireProof(newVal);
    if (rememberPreference && typeof window !== 'undefined') {
      localStorage.setItem('eduest_pref_proof', String(newVal));
    }
  };
  
  // 선택된 문제들 (바구니)
  const [selectedFiles, setSelectedFiles] = useState<{
    drive_id: string;
    name: string;
    question_image_drive_id?: string | null;
    folder_name?: string | null;
    folder_path?: string | null;
    question_number?: number | null;
    display_name?: string | null;
  }[]>([]);
  // 🌟 바구니 정렬 모드: 'manual' (수동) | 'round_asc' (회차 오름차순) | 'round_desc' (회차 내림차순)
  const [basketSortMode, setBasketSortMode] = useState<'manual' | 'round_asc' | 'round_desc'>('manual');

  // 추출된 문제 정보 (이미지 URL, 정답 등)
  const [extractedQuestions, setExtractedQuestions] = useState<ExamQuestion[]>([]);
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractionDone, setExtractionDone] = useState(false);

  // 🧮 정답 검수/수정용 수식 키패드 상태 & 입력창 ref
  const [openMathKeypadKey, setOpenMathKeypadKey] = useState<string | null>(null);
  const answerInputRefs = useRef<Record<string, HTMLInputElement | HTMLTextAreaElement | null>>({});
  const activeAnswerInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  // 🌟 문항 배점 모드 ('auto' | 'manual') 및 양방향 스마트 보정 상태
  const [pointsMode, setPointsMode] = useState<'auto' | 'manual'>('auto');
  // 'none' | 'add' (올리는 보정) | 'subtract' (깎는 보정) | 'micro_add' (미세 올림) | 'micro_sub' (미세 깎기)
  const [adjustMode, setAdjustMode] = useState<'none' | 'add' | 'subtract' | 'micro_add' | 'micro_sub'>('none');
  const [selectedAdjustIndices, setSelectedAdjustIndices] = useState<Set<number>>(new Set());
  // 🌟 [신규] 배점 템플릿 모달 상태
  const [isScoreTemplateModalOpen, setIsScoreTemplateModalOpen] = useState(false);
  // 🌟 [신규] 생성된 시험지 문항·객관식 보기 편집 모달 상태
  const [choicesEditExam, setChoicesEditExam] = useState<ExamPaper | null>(null);
  // 🌟 [신규] 특정 문항 유형 하이라이트 상태 ('ALL' | 'MULTIPLE' | 'SHORT' | 'DESCRIPTIVE')
  const [highlightQuestionType, setHighlightQuestionType] = useState<'ALL' | 'MULTIPLE' | 'SHORT' | 'DESCRIPTIVE'>('ALL');

  // 🌟 문항별 단독 병렬 재추출 상태 및 비교 모달 상태
  const [reExtractingIds, setReExtractingIds] = useState<Set<string>>(new Set());
  const [diffModalInfo, setDiffModalInfo] = useState<{
    questionIndex: number;
    currentData: any;
    newData: any;
  } | null>(null);

  // 배정할 학생 IDs
  const [assignedStudentIds, setAssignedStudentIds] = useState<string[]>([]);
  const [studentGradeFilter, setStudentGradeFilter] = useState('ALL');

  // ── 모달 상태 ──
  // 학생 배정 수정 모달
  const [assignModalExam, setAssignModalExam] = useState<ExamPaper | null>(null);
  const [modalAssignedIds, setModalAssignedIds] = useState<string[]>([]);
  const [modalStudentOverrides, setModalStudentOverrides] = useState<Record<string, StudentOverrideConfig>>({});
  const [modalSaving, setModalSaving] = useState(false);
  const [allowMultiStudentOverride, setAllowMultiStudentOverride] = useState(false);
  const [assignModalGradeFilter, setAssignModalGradeFilter] = useState<string>('ALL');
  const [assignModalSearch, setAssignModalSearch] = useState<string>('');

  // 🏷️ 필터칩 시스템 및 즐겨찾기 프리셋 상태
  const [filterChips, setFilterChips] = useState<ExamFilterChip[]>([]);
  const [selectedFilterChipIds, setSelectedFilterChipIds] = useState<string[]>([]); // 다중 선택 칩 IDs
  const [filterMatchMode, setFilterMatchMode] = useState<'AND' | 'OR'>('AND'); // 🎯 AND vs 📚 OR
  const [isUncategorizedFilter, setIsUncategorizedFilter] = useState<boolean>(false); // 🏷️ 미분류 필터 활성화 여부
  const [filterPresets, setFilterPresets] = useState<FilterPreset[]>([]); // ⭐ 즐겨찾기 프리셋 목록
  const [activePresetId, setActivePresetId] = useState<string | null>(null); // 현재 적용 중인 즐겨찾기 ID
  const [isFilterStudioOpen, setIsFilterStudioOpen] = useState(false);
  const [isPresetModalOpen, setIsPresetModalOpen] = useState(false);
  const [presetModalMode, setPresetModalMode] = useState<'save' | 'manage'>('save');
  const [newExamFilterChipIds, setNewExamFilterChipIds] = useState<string[]>([]);

  // ⏱️ 시험지 통합 수정 모달 상태 (제목 + 시간 + 필터칩)
  const [durationModalExam, setDurationModalExam] = useState<ExamPaper | null>(null);
  const [editTitleValue, setEditTitleValue] = useState<string>('');
  const [editDurationValue, setEditDurationValue] = useState<number>(50);
  const [editIsNoLimit, setEditIsNoLimit] = useState<boolean>(false);
  const [editFilterChipIds, setEditFilterChipIds] = useState<string[]>([]);
  const [isSavingDuration, setIsSavingDuration] = useState<boolean>(false);

  // 🌟 [신규 기능 1] 시험지 다중 선택 일괄 작업 상태
  const [selectedExamIds, setSelectedExamIds] = useState<Set<string>>(new Set());
  const [isBatchAssignModalOpen, setIsBatchAssignModalOpen] = useState(false);
  const [isBatchChipModalOpen, setIsBatchChipModalOpen] = useState(false);
  const [isBatchOperating, setIsBatchOperating] = useState(false);

  // 🌟 [신규 기능 2] 학생 누적 성적 및 추이 리포트 모달 상태
  const [perfModalStudent, setPerfModalStudent] = useState<Student | null>(null);

  // 응시 결과 현황 모달
  const [resultsModalExam, setResultsModalExam] = useState<ExamPaper | null>(null);
  const [tempProgressMap, setTempProgressMap] = useState<Record<string, any>>({});
  // 🌟 [선택 학생 실시간 풀이 상태] 학생 필터 시 해당 학생의 시험지별 임시 풀이 현황 { [examId]: StudentTempProgress }
  const [studentTempProgressMap, setStudentTempProgressMap] = useState<Record<string, any>>({});
  const [liveMonitoringStudent, setLiveMonitoringStudent] = useState<{ student: any; progress?: any } | null>(null);
  const [examSubmissions, setExamSubmissions] = useState<any[]>([]);
  const [loadingResults, setLoadingResults] = useState(false);
  const [batchGradingExam, setBatchGradingExam] = useState<ExamPaper | null>(null);
  const [batchGradingInitialStudentId, setBatchGradingInitialStudentId] = useState<string | undefined>(undefined);

  // 🌟 학생별 응시 상세 모달 (문항별 맞음/틀림/모름 및 소요시간 + 초기화 이력)
  const [detailStudent, setDetailStudent] = useState<{
    student: Student;
    submission: any | null;
    exam: ExamPaper;
    resetArchives?: any[];
  } | null>(null);
  const [overridingQuestionId, setOverridingQuestionId] = useState<string | null>(null);
  const [teacherSolutionModalDriveId, setTeacherSolutionModalDriveId] = useState<string | null>(null);

  // 🌟 전체 제출 기록 목록 (학생별 점수 뱃지 및 정렬, 통계용)
  const [allSubmissions, setAllSubmissions] = useState<any[]>([]);
  // 🌟 초기화 이력 요약 목록 (미응시/재응시 상태에서도 과거 기록 확인 가능)
  const [resetArchiveSummaries, setResetArchiveSummaries] = useState<any[]>([]);
  const [examResetArchives, setExamResetArchives] = useState<any[]>([]);
  const [selectedResultStudentIds, setSelectedResultStudentIds] = useState<Set<string>>(new Set());
  const [resetModalTargets, setResetModalTargets] = useState<ExamResetTarget[]>([]);

  // 👯 쌍둥이 저장소 및 오답 맞춤 시험지 모달 상태
  const [twinStore, setTwinStore] = useState<TwinStoreData | null>(null);
  const [wrongExamModal, setWrongExamModal] = useState<{
    student: Student;
    submission: any;
    exam: ExamPaper;
    wrongQuestions: ExamQuestion[];
  } | null>(null);
  const [wrongExamMode, setWrongExamMode] = useState<'twin' | 'original'>('twin');
  const [creatingWrongExamModal, setCreatingWrongExamModal] = useState(false);

  // 🌟 [오답 클리닉 세부 옵션 상태]
  const [twinStrategy, setTwinStrategy] = useState<'unsolved' | 'specific_round' | 'lowest_accuracy'>('unsolved');
  const [selectedSpecificRound, setSelectedSpecificRound] = useState<string>('1차');
  const [twinQuestionOverrides, setTwinQuestionOverrides] = useState<Record<string, { roundName: string; item: TwinQuestionItem } | 'original'>>({});
  const [wrongExamDurationMode, setWrongExamDurationMode] = useState<'auto' | 'custom' | 'unlimited'>('auto');
  const [wrongExamCustomMinutes, setWrongExamCustomMinutes] = useState<number>(15);
  const [wrongExamRemindPopup, setWrongExamRemindPopup] = useState<boolean>(false);
  const [changingTwinQuestionId, setChangingTwinQuestionId] = useState<string | null>(null);

  // 💎 [보물회수 전용 옵션 및 템플릿 상태]
  const [treasureEnabled, setTreasureEnabled] = useState<boolean>(true); // 기본 보물회수 모드 ON
  const [treasureRounds, setTreasureRounds] = useState<number>(3); // 3회차 반복
  const [treasureShuffle, setTreasureShuffle] = useState<boolean>(true); // 믹싱 ON
  const [treasureTimeMode, setTreasureTimeMode] = useState<TimeAttackMode>('percent'); // 타임어택 방식
  const [treasurePercentReduction, setTreasurePercentReduction] = useState<number>(10); // 10% 감소
  const [treasureManualDurations, setTreasureManualDurations] = useState<number[]>([]);
  const [treasureVariableReductions, setTreasureVariableReductions] = useState<number[]>([10, 15, 20]);
  const [treasureTemplates, setTreasureTemplates] = useState<TreasureTemplate[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('eduest_treasure_templates');
        if (saved) return JSON.parse(saved);
      } catch {}
    }
    return DEFAULT_TREASURE_TEMPLATES;
  });
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('tpl_standard');
  const [newTemplateNameInput, setNewTemplateNameInput] = useState<string>('');
  const [showSaveTemplateModal, setShowSaveTemplateModal] = useState<boolean>(false);

  // 🧩 [고등부·대량 오답용 할부·누적 보물회수 옵션 상태]
  const [installmentEnabled, setInstallmentEnabled] = useState<boolean>(false);
  const [installmentChunkSize, setInstallmentChunkSize] = useState<number>(5); // 디폴트 5문항 분할
  const [installmentDefaultRounds, setInstallmentDefaultRounds] = useState<number>(5); // 디폴트 5바퀴
  const [installmentSetRounds, setInstallmentSetRounds] = useState<Record<number, number>>({}); // 세트별 개별 바퀴수
  const [installmentSetStartDurations, setInstallmentSetStartDurations] = useState<Record<number, number>>({}); // 세트별 1바퀴 시작 시간(분) 수동 지정
  const [installmentUniformStartInput, setInstallmentUniformStartInput] = useState<number>(15); // 전 묶음 동일 시작시간 빠른 적용 입력
  const [installmentRecallBonusMin, setInstallmentRecallBonusMin] = useState<number>(3); // 리콜 1문항당 가산 분
  const [installmentManualSetDurations, setInstallmentManualSetDurations] = useState<Record<number, number[]>>({}); // 세트·바퀴별 수동 시간(분)
  const [installmentRecallMode, setInstallmentRecallMode] = useState<InstallmentRecallMode>('per_set'); // 디폴트 A안
  const [installmentRecallPoolCount, setInstallmentRecallPoolCount] = useState<number>(1);
  const [installmentRecallTwinMode, setInstallmentRecallTwinMode] = useState<InstallmentRecallTwinMode>('same'); // 디폴트 동일 문항
  const [installmentUnlockMode, setInstallmentUnlockMode] = useState<InstallmentUnlockMode>('sequential'); // 디폴트 완료 시 순차 해금
  const [installmentShowRecallBadge, setInstallmentShowRecallBadge] = useState<boolean>(true);

  // 템플릿 적용 함수
  const applyTreasureTemplate = (tpl: TreasureTemplate) => {
    setSelectedTemplateId(tpl.id);
    setTreasureRounds(tpl.total_rounds);
    setTreasureShuffle(tpl.enable_shuffle);
    setTreasureTimeMode(tpl.time_attack_mode);
    setTreasurePercentReduction(tpl.percent_reduction);
    if (tpl.manual_durations) setTreasureManualDurations(tpl.manual_durations);
    if (tpl.variable_reductions) setTreasureVariableReductions(tpl.variable_reductions);
    if (tpl.installment_preset) {
      setInstallmentEnabled(tpl.installment_preset.enabled);
      setInstallmentChunkSize(tpl.installment_preset.chunk_size);
      setInstallmentDefaultRounds(tpl.installment_preset.default_rounds_per_set);
      setInstallmentSetRounds({});
      setInstallmentSetStartDurations({});
      setInstallmentManualSetDurations({});
      setInstallmentRecallMode(tpl.installment_preset.recall_mode);
      setInstallmentRecallPoolCount(tpl.installment_preset.recall_pool_count || 1);
      setInstallmentRecallTwinMode(tpl.installment_preset.recall_twin_mode);
      setInstallmentUnlockMode(tpl.installment_preset.unlock_mode);
      setInstallmentShowRecallBadge(tpl.installment_preset.show_recall_badge ?? true);
    } else {
      setInstallmentEnabled(false);
    }
  };

  /**
   * 할부·누적 코스 미리보기 계산 (상단 요약 + 미리보기 카드 + 수동 초기화가 공유)
   */
  const installmentPreview = useMemo(() => {
    const totalQ = wrongExamModal?.wrongQuestions.length ?? 0;
    if (totalQ === 0) {
      return { sets: [] as Array<{
        setIndex: number;
        startNum: number;
        endNum: number;
        coreCount: number;
        recallCount: number;
        activeCount: number;
        setRounds: number;
        scaledBaseMin: number;
        effectiveStartMin: number;
        isPinnedStart: boolean;
        roundDurations: number[];
        setTotalMin: number;
      }>, totalCourseRounds: 0, totalCourseMinutes: 0 };
    }
    const safeChunk = Math.max(1, installmentChunkSize);
    const numSets = Math.ceil(totalQ / safeChunk);
    const baseMin = wrongExamDurationMode === 'unlimited' ? 0 : Math.max(1, wrongExamCustomMinutes);
    let cumulativePrevQ = 0;
    let totalCourseRounds = 0;
    let totalCourseMinutes = 0;

    // 먼저 세트별 기본/시작시간 메타 구성
    const metaSets = Array.from({ length: numSets }, (_, sIdx) => {
      const startNum = sIdx * safeChunk + 1;
      const endNum = Math.min((sIdx + 1) * safeChunk, totalQ);
      const coreCount = endNum - startNum + 1;
      const recallCount =
        sIdx === 0
          ? 0
          : installmentRecallMode === 'per_set'
          ? sIdx
          : Math.min(installmentRecallPoolCount, cumulativePrevQ);
      const activeCount = coreCount + recallCount;
      const setRounds = Math.max(1, installmentSetRounds[sIdx] ?? installmentDefaultRounds);
      const scaledBaseMin = getInstallmentScaledBaseMin(baseMin, totalQ, activeCount);
      const customStart = installmentSetStartDurations[sIdx];
      const isPinnedStart = baseMin > 0 && typeof customStart === 'number' && customStart > 0;
      const effectiveStartMin = baseMin <= 0 ? 0 : isPinnedStart ? Math.max(1, Math.round(customStart)) : scaledBaseMin;
      cumulativePrevQ += coreCount;

      return {
        setIndex: sIdx,
        startNum,
        endNum,
        coreCount,
        recallCount,
        activeCount,
        setRounds,
        scaledBaseMin,
        effectiveStartMin,
        isPinnedStart,
      };
    });

    const virtualPlanSets = metaSets.map(m => ({
      set_index: m.setIndex,
      question_ids: [] as string[],
      rounds: m.setRounds,
      start_duration_min: m.isPinnedStart ? m.effectiveStartMin : undefined,
      manual_round_durations: installmentManualSetDurations[m.setIndex],
    }));

    const sets = metaSets.map((m) => {
      const roundDurations = Array.from({ length: m.setRounds }, (_, rIdx) => {
        const r = rIdx + 1;
        return calculateInstallmentRoundDuration(
          baseMin,
          totalQ,
          m.activeCount,
          r,
          {
            time_attack_mode: treasureTimeMode,
            percent_reduction: treasurePercentReduction,
            manual_durations: treasureManualDurations,
            variable_reductions: treasureVariableReductions,
            installment: { sets: virtualPlanSets },
          },
          m.setIndex
        );
      });

      const setTotalMin = roundDurations.reduce((acc, d) => acc + d, 0);
      totalCourseRounds += m.setRounds;
      totalCourseMinutes += setTotalMin;

      return {
        ...m,
        roundDurations,
        setTotalMin,
      };
    });

    return { sets, totalCourseRounds, totalCourseMinutes };
  }, [
    wrongExamModal,
    installmentChunkSize,
    installmentDefaultRounds,
    installmentSetRounds,
    installmentSetStartDurations,
    installmentRecallMode,
    installmentRecallPoolCount,
    wrongExamDurationMode,
    wrongExamCustomMinutes,
    treasureTimeMode,
    treasurePercentReduction,
    treasureManualDurations,
    treasureVariableReductions,
    installmentManualSetDurations,
  ]);

  /**
   * 상단 기준시간/묶음별 시작시간 & 감소율 기반으로 수동 입력값(일괄·할부)을 채우는 헬퍼
   */
  const populateManualDurationsFromBase = (applyPercentDecay: boolean) => {
    const baseMin = Math.max(1, wrongExamCustomMinutes);
    const totalQ = wrongExamModal?.wrongQuestions.length ?? 0;

    // 1) 일반 일괄 회수용 회차 배열 채우기
    const nextBatch = Array.from({ length: Math.max(1, treasureRounds) }, (_, i) =>
      calculateRoundDuration(
        baseMin,
        i + 1,
        applyPercentDecay ? 'percent' : 'fixed',
        treasurePercentReduction
      )
    );
    setTreasureManualDurations(nextBatch);

    // 2) 할부 세트별 바퀴 배열 채우기 (묶음별 시작시간 반영)
    if (totalQ > 0) {
      const nextInst: Record<number, number[]> = {};
      installmentPreview.sets.forEach((s) => {
        nextInst[s.setIndex] = Array.from({ length: s.setRounds }, (_, rIdx) =>
          calculateInstallmentRoundDuration(
            baseMin,
            totalQ,
            s.activeCount,
            rIdx + 1,
            {
              time_attack_mode: applyPercentDecay ? 'percent' : 'fixed',
              percent_reduction: treasurePercentReduction,
              installment: {
                sets: installmentPreview.sets.map(ms => ({
                  set_index: ms.setIndex,
                  question_ids: [],
                  rounds: ms.setRounds,
                  start_duration_min: ms.effectiveStartMin > 0 ? ms.effectiveStartMin : undefined,
                })),
              },
            },
            s.setIndex
          )
        );
      });
      setInstallmentManualSetDurations(nextInst);
    }
  };

  // 새 템플릿 저장 함수
  const saveCurrentAsTemplate = (name: string) => {
    if (!name.trim()) return;
    const newTpl: TreasureTemplate = {
      id: `tpl_custom_${Date.now()}`,
      name: name.trim(),
      total_rounds: treasureRounds,
      enable_shuffle: treasureShuffle,
      time_attack_mode: treasureTimeMode,
      percent_reduction: treasurePercentReduction,
      manual_durations: treasureTimeMode === 'manual' ? treasureManualDurations : undefined,
      variable_reductions: treasureTimeMode === 'variable_percent' ? treasureVariableReductions : undefined,
      installment_preset: installmentEnabled
        ? {
            enabled: true,
            chunk_size: installmentChunkSize,
            default_rounds_per_set: installmentDefaultRounds,
            recall_mode: installmentRecallMode,
            recall_pool_count: installmentRecallPoolCount,
            recall_twin_mode: installmentRecallTwinMode,
            unlock_mode: installmentUnlockMode,
            show_recall_badge: installmentShowRecallBadge,
          }
        : undefined,
      is_custom: true,
    };
    const updated = [...treasureTemplates, newTpl];
    setTreasureTemplates(updated);
    setSelectedTemplateId(newTpl.id);
    if (typeof window !== 'undefined') {
      localStorage.setItem('eduest_treasure_templates', JSON.stringify(updated));
    }
    setNewTemplateNameInput('');
    setShowSaveTemplateModal(false);
    alert(`🎉 '${name}' 템플릿이 성공적으로 저장되었습니다!`);
  };

  // 템플릿 삭제 함수
  const deleteTreasureTemplate = (id: string) => {
    if (!confirm('선택한 템플릿을 삭제하시겠습니까?')) return;
    const updated = treasureTemplates.filter(t => t.id !== id);
    setTreasureTemplates(updated);
    if (selectedTemplateId === id) {
      setSelectedTemplateId('tpl_standard');
      applyTreasureTemplate(DEFAULT_TREASURE_TEMPLATES[0]);
    }
    if (typeof window !== 'undefined') {
      localStorage.setItem('eduest_treasure_templates', JSON.stringify(updated));
    }
  };

  // 🌟 [사용자 요청] 시험지 목록 필터링 상태 (검색어, 학년 필터, 학생 필터, 정렬 옵션, 시험지 종류 필터)
  const [examSearchInput, setExamSearchInput] = useState('');
  const [appliedExamSearch, setAppliedExamSearch] = useState('');
  const [examListGradeFilter, setExamListGradeFilter] = useState('ALL');
  const [selectedStudentFilterId, setSelectedStudentFilterId] = useState<string | 'ALL'>('ALL');
  const [examSortOption, setExamSortOption] = useState<'latest' | 'unsolved_first' | 'solved_only' | 'score_asc' | 'score_desc'>('latest');
  const [examListTypeFilter, setExamListTypeFilter] = useState<'ALL' | 'NORMAL' | 'WRONG'>('ALL');

  // 문제 미리보기 모달
  const [previewQuestion, setPreviewQuestion] = useState<ExamQuestion | null>(null);

  // 🖨️ 시험지 인쇄 모달 상태
  const [printModalExam, setPrintModalExam] = useState<ExamPaper | null>(null);
  // 📥 시험지 PDF 1:1 순차 직접 다운로드 상태
  const [pdfProgress, setPdfProgress] = useState<{
    examTitle: string;
    current: number;
    total: number;
    percent: number;
    message: string;
  } | null>(null);

  const handleDownloadExamPdf = async (exam: ExamPaper) => {
    if (pdfProgress) return;
    try {
      const estimatedPages = Math.ceil(exam.questions.length / 4) + 1;
      setPdfProgress({
        examTitle: exam.title,
        current: 0,
        total: estimatedPages,
        percent: 0,
        message: 'PDF 엔진 준비 중...',
      });
      await downloadExamAsPdf(exam, {
        academyName: 'Eduest 수학학원',
        onProgress: (p) => setPdfProgress({ examTitle: exam.title, ...p }),
      });
      await new Promise(r => setTimeout(r, 600));
    } catch (err) {
      console.error('PDF 다운로드 실패:', err);
      alert('PDF 생성 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.');
    } finally {
      setPdfProgress(null);
    }
  };

  // 1. 초기 데이터 로드 (시험지 목록, 학생 목록)
  const loadInitialData = async () => {
    try {
      setLoading(true);

      // 1) 시험지 목록 조회
      const examRes = await fetch('/api/test2/exam');
      const examData = await examRes.json();
      if (examData.success) {
        setExams(examData.exams || []);
      }

      // 2) 학생 목록 조회
      const { data: studentList } = await supabase
        .from('students')
        .select('id, name, grade')
        .order('grade', { ascending: true })
        .order('name', { ascending: true });
      if (studentList) {
        setStudents(studentList);
      }

      // 3) 전체 학생 제출 요약 목록 로드 (answers 제외 초경량 뷰 -> 95% 트래픽 절감 및 4.5MB 상한 예방)
      const subRes = await fetch('/api/test2/student-exams?mode=all_submission_summaries', { cache: 'no-store' });
      const subData = await subRes.json();
      if (subData?.success && Array.isArray(subData.submissions)) {
        setAllSubmissions(subData.submissions);
      } else {
        setAllSubmissions([]);
      }
      if (subData?.success && Array.isArray(subData.resetArchives)) {
        setResetArchiveSummaries(subData.resetArchives);
      } else {
        setResetArchiveSummaries([]);
      }

      // 4) 쌍둥이 메타데이터 로드
      await loadTwins();

      // 5) 필터칩 및 즐겨찾기 프리셋 목록 조회
      try {
        const chipRes = await fetch('/api/test2/filter-chips', { cache: 'no-store' });
        const chipData = await chipRes.json();
        if (chipData.success) {
          if (Array.isArray(chipData.chips)) {
            setFilterChips(chipData.chips);
          }
          if (Array.isArray(chipData.presets)) {
            setFilterPresets(chipData.presets);
          }
        }
      } catch (chipErr) {
        console.error('Failed to load filter chips and presets:', chipErr);
      }
    } catch (e) {
      console.error('Failed to load initial data:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInitialData();
  }, []);

  // 🔄 [신규] 특정 학생(또는 전체) 응시 현황 최신화 상태
  const [refreshingStudent, setRefreshingStudent] = useState(false);
  const [refreshSuccessMessage, setRefreshSuccessMessage] = useState<string | null>(null);

  // 🌟 [선택 학생 실시간 풀이 상태 로드]
  const fetchStudentTempProgress = async (studentId?: string) => {
    const targetId = studentId || (selectedStudentFilterId !== 'ALL' ? selectedStudentFilterId : null);
    if (!targetId || targetId === 'ALL') {
      setStudentTempProgressMap({});
      return;
    }
    try {
      const res = await fetch(`/api/test2/temp-progress?studentId=${targetId}`, { cache: 'no-store' });
      const data = await res.json();
      if (data.success && data.progressMap) {
        setStudentTempProgressMap(data.progressMap);
      } else {
        setStudentTempProgressMap({});
      }
    } catch (err) {
      console.error('Failed to fetch student temp progress:', err);
      setStudentTempProgressMap({});
    }
  };

  const handleRefreshStudentData = async (targetStudentId?: string, silent = false) => {
    try {
      if (!silent) setRefreshingStudent(true);

      const isSingleTarget = Boolean(targetStudentId && targetStudentId !== 'ALL');

      if (isSingleTarget && targetStudentId) {
        // 🎯 특정 학생 이벤트/최신화 시 해당 학생의 데이터만 증분 조회 (4.5MB -> 수십 KB)
        const [subRes, examRes] = await Promise.all([
          fetch(`/api/test2/student-exams?mode=submissions&studentId=${encodeURIComponent(targetStudentId)}`, { cache: 'no-store' }),
          fetch(`/api/test2/exam?studentId=${encodeURIComponent(targetStudentId)}`, { cache: 'no-store' }),
        ]);

        const [subData, examData] = await Promise.all([subRes.json(), examRes.json()]);

        if (subData?.success && Array.isArray(subData.submissions)) {
          setAllSubmissions(prev => [
            ...prev.filter(s => s.student_id !== targetStudentId),
            ...subData.submissions,
          ]);
        }
        if (subData?.success && Array.isArray(subData.resetArchives)) {
          setResetArchiveSummaries(prev => [
            ...prev.filter(a => a.student_id !== targetStudentId),
            ...subData.resetArchives,
          ]);
        }

        if (examData?.success && Array.isArray(examData.exams)) {
          const fetchedMap = new Map<string, ExamPaper>(examData.exams.map((ex: ExamPaper) => [ex.id, ex]));
          setExams(prev => {
            const existingIds = new Set(prev.map(e => e.id));
            const merged = prev.map(e => fetchedMap.get(e.id) || e);
            for (const ex of examData.exams as ExamPaper[]) {
              if (!existingIds.has(ex.id)) merged.unshift(ex);
            }
            return merged;
          });
        }
      } else {
        // 1) 전체 학생 제출 요약 최신화
        const subRes = await fetch('/api/test2/student-exams?mode=all_submission_summaries', { cache: 'no-store' });
        const subData = await subRes.json();
        if (subData?.success && Array.isArray(subData.submissions)) {
          setAllSubmissions(subData.submissions);
        }
        if (subData?.success && Array.isArray(subData.resetArchives)) {
          setResetArchiveSummaries(subData.resetArchives);
        }

        // 2) 시험지 목록 최신화
        const examRes = await fetch('/api/test2/exam', { cache: 'no-store' });
        const examData = await examRes.json();
        if (examData.success && Array.isArray(examData.exams)) {
          setExams(examData.exams);
        }
      }

      // 3) 특정 학생의 실시간 임시 풀이 상태 동기화
      const studentIdToFetch = targetStudentId || (selectedStudentFilterId !== 'ALL' ? selectedStudentFilterId : undefined);
      if (studentIdToFetch && studentIdToFetch !== 'ALL') {
        await fetchStudentTempProgress(studentIdToFetch);
      }

      if (!silent) {
        const studentObj = students.find((s) => s.id === targetStudentId);
        const name = studentObj ? studentObj.name : '학생';
        setRefreshSuccessMessage(`${name} 최신화 완료!`);
        setTimeout(() => setRefreshSuccessMessage(null), 2000);
      }
    } catch (err) {
      console.error('Error refreshing student data:', err);
    } finally {
      if (!silent) {
        setTimeout(() => setRefreshingStudent(false), 300);
      }
    }
  };

  // 🌟 특정 학생 필터링 시 실시간 풀이 상태 조회 및 10초 주기 자동 갱신 (백그라운드 탭 일시정지)
  useEffect(() => {
    if (selectedStudentFilterId !== 'ALL') {
      fetchStudentTempProgress(selectedStudentFilterId);
      const interval = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        fetchStudentTempProgress(selectedStudentFilterId);
      }, 10000);
      return () => clearInterval(interval);
    } else {
      setStudentTempProgressMap({});
    }
  }, [selectedStudentFilterId]);

  // 📡 실시간 학생 응시 완료 자동 감지 및 스마트 동기화
  useEffect(() => {
    const channel = supabase.channel('exam_manager_realtime_sync');

    // 1) 학생 시험 제출 이벤트 수신
    channel.on('broadcast', { event: 'exam_submitted' }, (payload: any) => {
      handleRefreshStudentData(payload?.payload?.student_id, true);
    });

    // 2) 모니터링 방 시험 상태 완료 이벤트 수신
    channel.on('broadcast', { event: 'proctor_sync' }, (payload: any) => {
      const p = payload?.payload;
      if (p?.test_status === 'FINISHED') {
        handleRefreshStudentData(p?.student_id, true);
      }
    });

    channel.subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // 2. 시험 DB 데이터 로드 (학년 필터 적용)
  const loadBankForExamCreation = async (grade: string) => {
    try {
      setLoadingBank(true);
      const res = await fetch(`/api/test2/bank?grade=${encodeURIComponent(grade)}`);
      const data = await res.json();
      if (data.success) {
        const catList: TestCategory[] = data.categories || [];
        setBankCategories(catList);
        setBankItems(data.items || []);

        // 모든 카테고리 기본 펼치기
        const initialExpanded = new Set<string>();
        catList.forEach(c => initialExpanded.add(c.id));
        setExpandedCategories(initialExpanded);
      } else {
        setBankCategories([]);
        setBankItems([]);
      }
    } catch (e) {
      console.error('Failed to load bank for exam:', e);
    } finally {
      setLoadingBank(false);
    }
  };

  // 학년 필터 또는 탭 진입 시 시험 DB 로드
  useEffect(() => {
    if (activeTab === 'create') {
      loadBankForExamCreation(bankGradeFilter);
    }
  }, [activeTab, bankGradeFilter]);

  // 카테고리 접기/펼치기 토글
  const toggleCategoryExpand = (catId: string) => {
    setExpandedCategories(prev => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  };

  // 🌟 바구니 정렬 로직 (폴더/회차 자연어 오름차순, 폴더/회차 내림차순)
  const applyBasketSort = (
    items: typeof selectedFiles, 
    mode: 'round_asc' | 'round_desc'
  ) => {
    return [...items].sort((a, b) => {
      // 1순위: 폴더 경로 우선 자연어 비교 (5.1 vs 5.2 vs 5.10 완벽 정렬)
      const pathA = a.folder_path || a.folder_name || '';
      const pathB = b.folder_path || b.folder_name || '';

      if (pathA !== pathB) {
        const pathCmp = compareNatural(pathA, pathB);
        return mode === 'round_asc' ? pathCmp : -pathCmp;
      }

      // 2순위: 동일 폴더 내에서는 항상 문항 번호 오름차순 (1번 -> 2번 -> ...)
      const qA = parseQuestionNumber(a);
      const qB = parseQuestionNumber(b);
      if (qA !== qB) {
        return qA - qB;
      }

      // 3순위: 파일명 자연어 정렬
      return compareNatural(a.name, b.name);
    });
  };

  const handleSortBasket = (mode: 'round_asc' | 'round_desc' | 'manual') => {
    setBasketSortMode(mode);
    if (mode === 'manual') return;

    setSelectedFiles(prev => {
      const sorted = applyBasketSort(prev, mode);

      // 이미 추출된 문제가 있다면 동일한 순서로 정렬 동기화
      if (extractedQuestions.length === sorted.length) {
        const orderMap = new Map(sorted.map((item, idx) => [item.drive_id, idx]));
        const sortedQ = [...extractedQuestions].sort((a, b) => {
          const idxA = orderMap.get(a.drive_id) ?? 0;
          const idxB = orderMap.get(b.drive_id) ?? 0;
          return idxA - idxB;
        });
        setExtractedQuestions(sortedQ);
      }

      return sorted;
    });
  };

  // 🌟 문항의 카테고리 + 상위 폴더 계층 풀 패스(Full Source Path) 생성 헬퍼
  const getFullSourcePath = (item: { category_id?: string; folder_path?: string | null; folder_name?: string | null }): string => {
    const cat = bankCategories.find(c => c.id === item.category_id);
    const catName = cat ? cat.name.trim() : '';
    const subPath = (item.folder_path || item.folder_name || '').trim();

    if (!catName && !subPath) return '';
    if (!catName) return subPath;
    if (!subPath) return catName;

    // 이미 경로 앞에 카테고리명이 포함되어 있는 경우 중복 결합 방지
    if (subPath === catName || subPath.startsWith(catName + ' >') || subPath.startsWith(catName + '>')) {
      return subPath;
    }
    return `${catName} > ${subPath}`;
  };

  // 문제 바구니에 파일 추가/제거 토글
  const toggleSelectFile = (file: {
    drive_id: string;
    name: string;
    question_image_drive_id?: string | null;
    folder_name?: string | null;
    folder_path?: string | null;
    question_number?: number | null;
    display_name?: string | null;
  }) => {
    setSelectedFiles(prev => {
      const exists = prev.some(f => f.drive_id === file.drive_id);
      let nextList = exists
        ? prev.filter(f => f.drive_id !== file.drive_id)
        : [...prev, file];

      if (basketSortMode !== 'manual') {
        nextList = applyBasketSort(nextList, basketSortMode);
      }
      return nextList;
    });
    setExtractionDone(false);
  };

  // 특정 카테고리 안의 모든 문제 일괄 선택
  // 특정 카테고리 안의 모든 문제 일괄 선택 (필터 활성화 시 필터 매칭 문항만 선택)
  const handleSelectAllInCategory = (categoryId: string) => {
    const catItems = bankItems.filter(i => i.category_id === categoryId);
    const targetItems = isFilterActive ? catItems.filter(isItemMatchedFilter) : catItems;

    if (targetItems.length === 0) {
      alert('설정된 필터 조건에 매칭되는 문제가 없습니다.');
      return;
    }

    // 카테고리 내에서도 폴더 경로 자연어 및 문항 번호 순으로 정렬하여 바구니에 담기
    const sortedCatItems = [...targetItems].sort((a, b) => {
      const pathA = a.folder_path || a.folder_name || '';
      const pathB = b.folder_path || b.folder_name || '';
      if (pathA !== pathB) {
        return compareNatural(pathA, pathB);
      }
      const qA = parseQuestionNumber(a);
      const qB = parseQuestionNumber(b);
      if (qA !== qB) return qA - qB;
      return compareNatural(a.name, b.name);
    });

    setSelectedFiles(prev => {
      const currentIds = new Set(prev.map(f => f.drive_id));
      const toAdd = sortedCatItems
        .filter(item => !currentIds.has(item.drive_id))
        .map(item => {
          const fullPath = getFullSourcePath(item);
          return {
            drive_id: item.drive_id,
            name: item.name,
            question_image_drive_id: item.question_image_drive_id,
            folder_name: fullPath || item.folder_name,
            folder_path: fullPath || item.folder_path,
            question_number: item.question_number,
            display_name: item.display_name,
          };
        });
      let nextList = [...prev, ...toAdd];
      if (basketSortMode !== 'manual') {
        nextList = applyBasketSort(nextList, basketSortMode);
      }
      return nextList;
    });
    setExtractionDone(false);
  };

  // 🌟 문항 필터 매칭 판정 헬퍼
  const isItemMatchedFilter = (item: TestBankItem): boolean => {
    if (!isFilterActive) return true;
    const qNum = parseQuestionNumber(item);

    // 1. 프리셋 검사
    if (qNumPreset === 'odd') {
      if (qNum === 999999 || qNum % 2 === 0) return false;
    } else if (qNumPreset === 'even') {
      if (qNum === 999999 || qNum % 2 !== 0) return false;
    } else if (qNumPreset === '1-5') {
      if (qNum < 1 || qNum > 5) return false;
    } else if (qNumPreset === '6-10') {
      if (qNum < 6 || qNum > 10) return false;
    }

    // 2. 직접 입력 구간 검사
    const s = qNumStart.trim() !== '' ? parseInt(qNumStart.trim(), 10) : null;
    const e = qNumEnd.trim() !== '' ? parseInt(qNumEnd.trim(), 10) : null;
    if (s !== null && !isNaN(s) && e !== null && !isNaN(e)) {
      if (qNum === 999999 || qNum < Math.min(s, e) || qNum > Math.max(s, e)) return false;
    } else if (s !== null && !isNaN(s)) {
      if (qNum === 999999 || qNum < s) return false;
    } else if (e !== null && !isNaN(e)) {
      if (qNum === 999999 || qNum > e) return false;
    }

    return true;
  };

  // 🌟 특정 소단원 폴더 전체 담기 / 비우기 토글 (필터 활성화 시 필터 매칭 문항 대상)
  const handleToggleFolderToBasket = (folderItems: TestBankItem[]) => {
    const targetItems = isFilterActive ? folderItems.filter(isItemMatchedFilter) : folderItems;
    if (targetItems.length === 0) {
      alert('설정된 필터 조건에 매칭되는 문제가 해당 폴더에 없습니다.');
      return;
    }

    const currentIds = new Set(selectedFiles.map(f => f.drive_id));
    const allInBasket = targetItems.every(item => currentIds.has(item.drive_id));

    if (allInBasket) {
      const targetDriveIds = new Set(targetItems.map(i => i.drive_id));
      setSelectedFiles(prev => prev.filter(f => !targetDriveIds.has(f.drive_id)));
    } else {
      const toAdd = targetItems
        .filter(item => !currentIds.has(item.drive_id))
        .map(item => {
          const fullPath = getFullSourcePath(item);
          return {
            drive_id: item.drive_id,
            name: item.name,
            question_image_drive_id: item.question_image_drive_id,
            folder_name: fullPath || item.folder_name,
            folder_path: fullPath || item.folder_path,
            question_number: item.question_number,
            display_name: item.display_name,
          };
        });
      setSelectedFiles(prev => {
        let nextList = [...prev, ...toAdd];
        if (basketSortMode !== 'manual') {
          nextList = applyBasketSort(nextList, basketSortMode);
        }
        return nextList;
      });
    }
    setExtractionDone(false);
  };

  // 🌟 필터 조건 매칭 문항들 일괄 담기
  const handleAddFilteredToBasket = (targetItems: TestBankItem[]) => {
    const matched = targetItems.filter(isItemMatchedFilter);
    if (matched.length === 0) {
      alert('설정한 필터 조건에 매칭되는 문제가 없습니다.');
      return;
    }

    const currentIds = new Set(selectedFiles.map(f => f.drive_id));
    const toAdd = matched
      .filter(item => !currentIds.has(item.drive_id))
      .map(item => {
        const fullPath = getFullSourcePath(item);
        return {
          drive_id: item.drive_id,
          name: item.name,
          question_image_drive_id: item.question_image_drive_id,
          folder_name: fullPath || item.folder_name,
          folder_path: fullPath || item.folder_path,
          question_number: item.question_number,
          display_name: item.display_name,
        };
      });

    if (toAdd.length === 0) {
      alert('조건에 해당하는 모든 문제가 이미 바구니에 담겨 있습니다.');
      return;
    }

    setSelectedFiles(prev => {
      let nextList = [...prev, ...toAdd];
      if (basketSortMode !== 'manual') {
        nextList = applyBasketSort(nextList, basketSortMode);
      }
      return nextList;
    });
    setExtractionDone(false);
    alert(`🎯 필터 조건에 맞는 ${toAdd.length}개 문제가 바구니에 쏙 담겼습니다!`);
  };

  // 🌟 소단원 폴더 접기/펼치기 토글
  const toggleSubFolderExpand = (folderKey: string, currentExpanded: boolean) => {
    setSubFolderExpandState(prev => ({
      ...prev,
      [folderKey]: !currentExpanded,
    }));
  };

  // 문제 바구니 순서 이동 (위로)
  const moveFileUp = (index: number) => {
    if (index === 0) return;
    setBasketSortMode('manual');
    const next = [...selectedFiles];
    const temp = next[index - 1];
    next[index - 1] = next[index];
    next[index] = temp;
    setSelectedFiles(next);

    if (extractedQuestions.length === next.length) {
      const nextQ = [...extractedQuestions];
      const tempQ = nextQ[index - 1];
      nextQ[index - 1] = nextQ[index];
      nextQ[index] = tempQ;
      setExtractedQuestions(nextQ);
    }
  };

  // 문제 바구니 순서 이동 (아래로)
  const moveFileDown = (index: number) => {
    if (index === selectedFiles.length - 1) return;
    setBasketSortMode('manual');
    const next = [...selectedFiles];
    const temp = next[index + 1];
    next[index + 1] = next[index];
    next[index] = temp;
    setSelectedFiles(next);

    if (extractedQuestions.length === next.length) {
      const nextQ = [...extractedQuestions];
      const tempQ = nextQ[index + 1];
      nextQ[index + 1] = nextQ[index];
      nextQ[index] = tempQ;
      setExtractedQuestions(nextQ);
    }
  };

  // 문제 삭제
  const removeSelectedFile = (driveId: string) => {
    setSelectedFiles(prev => prev.filter(f => f.drive_id !== driveId));
    setExtractedQuestions(prev => prev.filter(q => q.drive_id !== driveId));
  };

  // 🌟 문제 이미지 및 정답 자동 추출 API 호출
  const handleExtractQuestions = async () => {
    if (selectedFiles.length === 0) {
      alert('시험지에 포함할 문제를 최소 1개 이상 선택해주세요.');
      return;
    }

    try {
      setIsExtracting(true);
      const res = await fetch('/api/test2/extract-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: selectedFiles }),
      });
      const data = await res.json();

      if (data.success && Array.isArray(data.questions)) {
        const count = data.questions.length;
        // 100 / N 의 소수 둘째 자리 버림 (1자리 취함) 기본 배점 계산
        const basePoint10 = count > 0 ? Math.floor(1000 / count) : 0;
        const initializedQuestions = data.questions.map((q: ExamQuestion) => ({
          ...q,
          points: typeof q.points === 'number' && q.points > 0 ? q.points : basePoint10 / 10,
        }));
        setExtractedQuestions(initializedQuestions);
        setExtractionDone(true);
        setAdjustMode('none');
        setSelectedAdjustIndices(new Set());
      } else {
        alert(`문제 추출 중 오류: ${data.error || '알 수 없는 오류'}`);
      }
    } catch (e: any) {
      console.error('Failed to extract questions:', e);
      alert('문제 추출 중 오류가 발생했습니다.');
    } finally {
      setIsExtracting(false);
    }
  };

  // 🌟 특정 문항 단독 재추출 핸들러 (병렬 비동기 지원)
  const handleReExtractSingleQuestion = async (qIndex: number) => {
    const targetQ = extractedQuestions[qIndex];
    if (!targetQ || !targetQ.drive_id) return;

    // 해당 문항에 대응하는 selectedFiles 찾기 (fallback)
    const matchingFile = selectedFiles.find(f => f.drive_id === targetQ.drive_id) || {
      drive_id: targetQ.drive_id,
      name: targetQ.name,
      folder_name: targetQ.folder_name,
      question_number: targetQ.question_number,
      display_name: targetQ.display_name,
    };

    setReExtractingIds(prev => new Set(prev).add(targetQ.drive_id));

    try {
      const res = await fetch('/api/test2/extract-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: [matchingFile] }),
      });
      const data = await res.json();

      if (data.success && Array.isArray(data.questions) && data.questions.length > 0) {
        const newlyExtracted = data.questions[0];
        // 비교 모달 띄우기
        setDiffModalInfo({
          questionIndex: qIndex,
          currentData: targetQ,
          newData: newlyExtracted,
        });
      } else {
        alert(`문항 ${qIndex + 1} 재추출 실패: ${data.error || '알 수 없는 오류'}`);
      }
    } catch (e: any) {
      console.error(`Failed to re-extract question ${targetQ.name}:`, e);
      alert(`문항 ${qIndex + 1} 재추출 중 네트워크 오류가 발생했습니다.`);
    } finally {
      setReExtractingIds(prev => {
        const next = new Set(prev);
        next.delete(targetQ.drive_id);
        return next;
      });
    }
  };

  // 🌟 비교 모달에서 새 추출 결과(또는 수정값) 적용 핸들러
  const handleApplyExtractedDiff = (appliedData: any) => {
    if (!diffModalInfo) return;
    const targetIdx = diffModalInfo.questionIndex;
    setExtractedQuestions(prev => {
      const next = [...prev];
      const ans = String(appliedData.answer ?? next[targetIdx].answer ?? '').trim();
      const nextType =
        appliedData.question_type ||
        (appliedData.is_descriptive ? 'DESCRIPTIVE' : (/^[1-5]$/.test(ans) ? 'MULTIPLE' : 'SHORT'));
      next[targetIdx] = {
        ...next[targetIdx],
        answer: appliedData.answer,
        raw_answer: appliedData.raw_answer || next[targetIdx].raw_answer,
        is_descriptive: nextType === 'DESCRIPTIVE' || !!appliedData.is_descriptive,
        question_type: nextType,
        sub_questions: Array.isArray(appliedData.sub_questions) && appliedData.sub_questions.length > 0
          ? appliedData.sub_questions
          : undefined,
        image_url: appliedData.image_url || next[targetIdx].image_url,
        choices: undefined,
        original_short_answer: undefined,
      };
      return next;
    });
  };

  // 선생님의 정답 수정 반영
  const handleUpdateQuestionAnswer = (qIndex: number, newAnswer: string) => {
    setExtractedQuestions(prev => {
      const next = [...prev];
      const cur = next[qIndex];
      if (!cur) return prev;
      const trimmed = newAnswer.trim();
      const hasCircledInput = /[①②③④⑤❶❷❸❹❺]/.test(trimmed);
      const circledToNum: Record<string, string> = { '①': '1', '②': '2', '③': '3', '④': '4', '⑤': '5', '❶': '1', '❷': '2', '❸': '3', '❹': '4', '❺': '5' };
      const normalizedVal = circledToNum[trimmed] || newAnswer;
      const nextType = cur.is_descriptive
        ? 'DESCRIPTIVE'
        : hasCircledInput || cur.question_type === 'MULTIPLE' || cur.choices?.length === 5
        ? 'MULTIPLE'
        : cur.question_type === 'SHORT'
        ? 'SHORT'
        : 'SHORT';
      next[qIndex] = {
        ...cur,
        answer: normalizedVal,
        question_type: nextType,
      };
      return next;
    });
  };

  // ✨ 단답형/서술형 문항 하이브리드 객관식화 (규칙 기반 자동 선지 생성 + 문장형 수동/주입 지원)
  const handleConvertQuestionToMultiple = (qIndex: number) => {
    const q = extractedQuestions[qIndex];
    if (!q) return;
    if (Array.isArray(q.sub_questions) && q.sub_questions.length >= 2) {
      alert('소문항이 2개 이상 분할된 문항은 객관식화할 수 없습니다.');
      return;
    }
    const baseAns = (q.original_short_answer || q.answer || '').trim();
    if (!baseAns) {
      alert('정답이 비어 있어 객관식 보기를 생성할 수 없습니다.');
      return;
    }

    const generated = generateChoicesFromShortAnswer(baseAns);
    setExtractedQuestions(prev => {
      const next = [...prev];
      if (generated) {
        next[qIndex] = {
          ...q,
          original_short_answer: q.original_short_answer || q.answer,
          choices: generated.choices,
          answer: String(generated.correctIndex),
          question_type: 'MULTIPLE',
          is_descriptive: false,
        };
      } else {
        next[qIndex] = {
          ...q,
          original_short_answer: q.original_short_answer || q.answer,
          choices: [baseAns, '', '', '', ''],
          answer: '1',
          question_type: 'MULTIPLE',
          is_descriptive: false,
        };
      }
      return next;
    });

    if (!generated) {
      alert('긴 문장형/복합 답안입니다. ①번에 원래 정답을 채웠으니 나머지 오답 보기를 직접 입력하시거나, 시험지 발행 후 마눌에게 선지 주입을 요청해 주세요!');
    }
  };

  // 객관식화된 문항을 원래 단답형으로 복구
  const handleRevertMultipleToShort = (qIndex: number) => {
    const q = extractedQuestions[qIndex];
    if (!q) return;
    const restoredAns = q.original_short_answer || q.answer;
    setExtractedQuestions(prev => {
      const next = [...prev];
      next[qIndex] = {
        ...q,
        answer: restoredAns,
        choices: undefined,
        original_short_answer: undefined,
        question_type: /^[1-5]$/.test(restoredAns.trim()) ? 'MULTIPLE' : 'SHORT',
        is_descriptive: false,
      };
      return next;
    });
  };

  const handleUpdateQuestionChoice = (qIndex: number, choiceIdx: number, value: string) => {
    setExtractedQuestions(prev => {
      const next = [...prev];
      const cur = next[qIndex];
      if (!cur) return prev;
      const nextChoices = Array.isArray(cur.choices) ? [...cur.choices] : ['', '', '', '', ''];
      nextChoices[choiceIdx] = value;
      next[qIndex] = { ...cur, choices: nextChoices };
      return next;
    });
  };

  // 문항의 서술형(선생님 직접 채점) 토글
  const handleToggleQuestionDescriptive = (qIndex: number) => {
    setExtractedQuestions(prev => {
      const next = [...prev];
      const isDesc = !next[qIndex].is_descriptive;
      next[qIndex] = {
        ...next[qIndex],
        is_descriptive: isDesc,
        question_type: isDesc ? 'DESCRIPTIVE' : (/^[1-5]$/.test(next[qIndex].answer) ? 'MULTIPLE' : 'SHORT'),
      };
      return next;
    });
  };

  // 문항 유형 직접 변경 ('MULTIPLE' | 'SHORT' | 'DESCRIPTIVE')
  const handleChangeQuestionType = (qIndex: number, newType: 'MULTIPLE' | 'SHORT' | 'DESCRIPTIVE') => {
    setExtractedQuestions(prev => {
      const next = [...prev];
      next[qIndex] = {
        ...next[qIndex],
        question_type: newType,
        is_descriptive: newType === 'DESCRIPTIVE',
      };
      return next;
    });
  };

  // 소문항 추가
  const handleAddSubQuestion = (qIndex: number) => {
    setExtractedQuestions(prev => {
      const next = [...prev];
      const currentSubs = next[qIndex].sub_questions || [];
      const nextNum = currentSubs.length + 1;
      const newSub: ExamSubQuestion = {
        label: `(${nextNum})`,
        answer: '',
      };
      const updatedSubs = [...currentSubs, newSub];
      next[qIndex] = {
        ...next[qIndex],
        sub_questions: updatedSubs,
        question_type: next[qIndex].question_type === 'MULTIPLE' ? 'SHORT' : next[qIndex].question_type,
      };
      return next;
    });
  };

  // 소문항 수정
  const handleUpdateSubQuestion = (qIndex: number, subIndex: number, field: 'label' | 'answer', val: string) => {
    setExtractedQuestions(prev => {
      const next = [...prev];
      const subs = [...(next[qIndex].sub_questions || [])];
      if (subs[subIndex]) {
        subs[subIndex] = {
          ...subs[subIndex],
          [field]: val,
        };
      }
      next[qIndex] = {
        ...next[qIndex],
        sub_questions: subs,
      };
      return next;
    });
  };

  // 소문항 삭제
  const handleRemoveSubQuestion = (qIndex: number, subIndex: number) => {
    setExtractedQuestions(prev => {
      const next = [...prev];
      const subs = [...(next[qIndex].sub_questions || [])];
      subs.splice(subIndex, 1);
      next[qIndex] = {
        ...next[qIndex],
        sub_questions: subs.length > 0 ? subs : undefined,
      };
      return next;
    });
  };

  // 🌟 문항 배점 총합 및 오차 계산 (소수 1자리 정밀도, 10배 정수 연산으로 자바스크립트 소수점 오차 방지)
  const totalPoints10 = useMemo(() => {
    return extractedQuestions.reduce((sum, q) => sum + Math.round((Number(q.points) || 0) * 10), 0);
  }, [extractedQuestions]);

  const totalPoints = useMemo(() => Math.round(totalPoints10) / 10, [totalPoints10]);
  const pointsDiff10 = useMemo(() => 1000 - totalPoints10, [totalPoints10]); // 100.0 * 10 = 1000
  const pointsDiff = useMemo(() => Math.round(pointsDiff10) / 10, [pointsDiff10]);

  // 🌟 [유형 상황] 객관식, 단답형, 서술형 문항 수 및 배점 실시간 통계 (10배 정수 연산)
  const questionTypeStats = useMemo(() => {
    let multipleCount = 0;
    let multiplePoints10 = 0;
    let shortCount = 0;
    let shortPoints10 = 0;
    let descriptiveCount = 0;
    let descriptivePoints10 = 0;

    extractedQuestions.forEach((q) => {
      const p10 = Math.round((Number(q.points) || 0) * 10);
      const isDescriptive = q.question_type === 'DESCRIPTIVE' || !!q.is_descriptive;
      const isMultiple = q.question_type === 'MULTIPLE' || (!q.question_type && !isDescriptive && /^[1-5]$/.test(String(q.answer || '').trim()));

      if (isDescriptive) {
        descriptiveCount++;
        descriptivePoints10 += p10;
      } else if (isMultiple) {
        multipleCount++;
        multiplePoints10 += p10;
      } else {
        shortCount++;
        shortPoints10 += p10;
      }
    });

    return {
      multiple: { count: multipleCount, points: Math.round(multiplePoints10) / 10 },
      short: { count: shortCount, points: Math.round(shortPoints10) / 10 },
      descriptive: { count: descriptiveCount, points: Math.round(descriptivePoints10) / 10 },
      totalCount: extractedQuestions.length,
      totalPoints: Math.round(totalPoints10) / 10,
    };
  }, [extractedQuestions, totalPoints10]);

  // 문항별 배점 수동 직접 수정
  const handleUpdateQuestionPoints = (qIndex: number, newPoints: number) => {
    setExtractedQuestions(prev => {
      const next = [...prev];
      if (next[qIndex]) {
        const p10 = isNaN(newPoints) ? 0 : Math.max(0, Math.round(newPoints * 10));
        next[qIndex] = { ...next[qIndex], points: p10 / 10 };
      }
      return next;
    });
  };

  // 문항별 배점 스텝 증감 (+0.5, -0.5, +0.1, -0.1)
  const handleStepQuestionPoints = (qIndex: number, delta: number) => {
    setExtractedQuestions(prev => {
      const next = [...prev];
      if (next[qIndex]) {
        const cur10 = Math.round((Number(next[qIndex].points) || 0) * 10);
        const d10 = Math.round(delta * 10);
        const next10 = Math.max(0, cur10 + d10);
        next[qIndex] = { ...next[qIndex], points: next10 / 10 };
      }
      return next;
    });
  };

  // 🤖 자동 균등 배점 (100 / N 의 소수 둘째 자리 버림 기본값 적용)
  const handleApplyAutoPoints = () => {
    const count = extractedQuestions.length;
    if (count === 0) return;
    const basePoint10 = Math.floor(1000 / count);
    setExtractedQuestions(prev => prev.map(q => ({
      ...q,
      points: basePoint10 / 10,
    })));
    setAdjustMode('none');
    setSelectedAdjustIndices(new Set());
  };

  // ⚡ 원클릭 스마트 100점 완성 (기본 균등 + 부족분을 뒤쪽 고난도/서술형 문항부터 0.1점씩 자동 채움)
  const handleApplySmart100Points = () => {
    const count = extractedQuestions.length;
    if (count === 0) return;
    const basePoint10 = Math.floor(1000 / count);
    const remainder10 = 1000 - (basePoint10 * count);
    setExtractedQuestions(prev => prev.map((q, idx) => {
      const shouldAdd = idx >= count - remainder10;
      const pt10 = basePoint10 + (shouldAdd ? 1 : 0);
      return {
        ...q,
        points: pt10 / 10,
      };
    }));
    setAdjustMode('none');
    setSelectedAdjustIndices(new Set());
  };

  // 🌟 보정 문항 선택 토글 (보정 모드 시 문항 카드 클릭)
  const handleToggleAdjustQuestion = (qIndex: number) => {
    if (adjustMode === 'micro_add') {
      // 미세 올림: 클릭한 1개 문항에 남은 부족분(pointsDiff) 바로 추가!
      if (pointsDiff10 > 0) {
        setExtractedQuestions(prev => {
          const next = [...prev];
          if (next[qIndex]) {
            const cur10 = Math.round((Number(next[qIndex].points) || 0) * 10);
            next[qIndex] = { ...next[qIndex], points: (cur10 + pointsDiff10) / 10 };
          }
          return next;
        });
      }
      setAdjustMode('none');
      setSelectedAdjustIndices(new Set());
      return;
    }

    if (adjustMode === 'micro_sub') {
      // 미세 깎기: 클릭한 1개 문항에서 남은 초과분(|pointsDiff|) 바로 차감!
      if (pointsDiff10 < 0) {
        const excess10 = Math.abs(pointsDiff10);
        setExtractedQuestions(prev => {
          const next = [...prev];
          if (next[qIndex]) {
            const cur10 = Math.round((Number(next[qIndex].points) || 0) * 10);
            const next10 = Math.max(5, cur10 - excess10); // 최소 0.5점 유지
            next[qIndex] = { ...next[qIndex], points: next10 / 10 };
          }
          return next;
        });
      }
      setAdjustMode('none');
      setSelectedAdjustIndices(new Set());
      return;
    }

    // 일반 'add' (올리는 보정) 또는 'subtract' (깎는 보정) 모드
    setSelectedAdjustIndices(prev => {
      const next = new Set(prev);
      if (next.has(qIndex)) {
        next.delete(qIndex);
      } else {
        next.add(qIndex);
      }
      return next;
    });
  };

  // 🌟 선택된 문항들에 보정 점수 적용 (n분의 1 분배)
  const handleExecuteBatchAdjustment = () => {
    const k = selectedAdjustIndices.size;
    if (k === 0) return;

    if (adjustMode === 'add') {
      if (pointsDiff10 <= 0) return;
      const step10 = Math.floor(pointsDiff10 / k);
      if (step10 <= 0) {
        alert(`선택한 문항 수(${k}개)가 남은 부족 점수(${pointsDiff.toFixed(1)}점)보다 많아 균등 분배할 수 없습니다.\n문항 수를 줄이거나 [미세 올림] 버튼을 이용해주세요.`);
        return;
      }
      const rem10 = pointsDiff10 - (step10 * k);
      setExtractedQuestions(prev => prev.map((q, idx) => {
        if (selectedAdjustIndices.has(idx)) {
          const cur10 = Math.round((Number(q.points) || 0) * 10);
          return { ...q, points: (cur10 + step10) / 10 };
        }
        return q;
      }));
      setSelectedAdjustIndices(new Set());
      if (rem10 === 0) {
        setAdjustMode('none');
      } else {
        setAdjustMode('micro_add');
      }
    } else if (adjustMode === 'subtract') {
      const excess10 = Math.abs(pointsDiff10);
      if (excess10 <= 0) return;
      const step10 = Math.floor(excess10 / k);
      if (step10 <= 0) {
        alert(`선택한 문항 수(${k}개)가 초과 점수(${Math.abs(pointsDiff).toFixed(1)}점)보다 많아 균등 분배할 수 없습니다.\n문항 수를 줄이거나 [미세 깎기] 버튼을 이용해주세요.`);
        return;
      }
      const rem10 = excess10 - (step10 * k);
      setExtractedQuestions(prev => prev.map((q, idx) => {
        if (selectedAdjustIndices.has(idx)) {
          const cur10 = Math.round((Number(q.points) || 0) * 10);
          const next10 = Math.max(5, cur10 - step10);
          return { ...q, points: next10 / 10 };
        }
        return q;
      }));
      setSelectedAdjustIndices(new Set());
      if (rem10 === 0) {
        setAdjustMode('none');
      } else {
        setAdjustMode('micro_sub');
      }
    }
  };

  // 🌟 [신규] 배점 템플릿 원클릭("딸깍") 적용 헬퍼
  const handleApplyScoreTemplate = (templatePoints: number[], templateName: string) => {
    setExtractedQuestions(prev => {
      return prev.map((q, idx) => {
        if (idx < templatePoints.length) {
          const pt10 = Math.round(Number(templatePoints[idx]) * 10);
          return {
            ...q,
            points: pt10 / 10,
          };
        }
        return q;
      });
    });
    setPointsMode('manual');
    setAdjustMode('none');
    setSelectedAdjustIndices(new Set());
    alert(`✓ '${templateName}' 배점 템플릿이 성공적으로 적용되었습니다!`);
  };

  // 학생 배정 체크박스 토글
  const toggleStudentAssign = (studentId: string) => {
    setAssignedStudentIds(prev =>
      prev.includes(studentId) ? prev.filter(id => id !== studentId) : [...prev, studentId]
    );
  };

  // 필터링된 학생 전체 선택 / 해제
  const handleSelectAllFilteredStudents = (studentsToSelect: Student[]) => {
    const idsToSelect = studentsToSelect.map(s => s.id);
    const allSelected = idsToSelect.every(id => assignedStudentIds.includes(id));
    if (allSelected) {
      setAssignedStudentIds(prev => prev.filter(id => !idsToSelect.includes(id)));
    } else {
      setAssignedStudentIds(prev => Array.from(new Set([...prev, ...idsToSelect])));
    }
  };

  // 🚀 최종 시험지 생성 및 저장
  const handleCreateExam = async () => {
    if (!examTitle.trim()) {
      alert('시험지 제목을 입력해주세요.');
      return;
    }
    if (selectedFiles.length === 0) {
      alert('시험지에 포함할 문제를 선택해주세요.');
      return;
    }
    if (!extractionDone || extractedQuestions.length === 0) {
      alert('먼저 [문제 이미지 및 정답 추출]을 실행해주세요.');
      return;
    }
    if (!isNoTimeLimit && (!examDuration || examDuration <= 0)) {
      alert('제한 시간을 분 단위로 입력하거나 [제한시간 없음]을 체크해주세요.');
      return;
    }
    for (let i = 0; i < extractedQuestions.length; i++) {
      const q = extractedQuestions[i];
      if (Array.isArray(q.choices) && q.choices.length > 0) {
        if (q.choices.length !== 5 || q.choices.some(c => !String(c || '').trim())) {
          alert(`문항 ${i + 1}의 객관식 보기 ①~⑤를 모두 입력해주세요.`);
          return;
        }
        if (!/^[1-5]$/.test(String(q.answer || '').trim())) {
          alert(`문항 ${i + 1}의 객관식 정답 번호(1~5)를 선택해주세요.`);
          return;
        }
      }
    }
    if (pointsDiff !== 0) {
      const proceed = confirm(
        `⚠️ 현재 문항들의 총점 합계가 ${totalPoints.toFixed(1)}점입니다 (100.0점이 아닙니다).\n\n그래도 이 배점으로 시험지를 생성하시겠습니까?`
      );
      if (!proceed) return;
    }

    try {
      setLoading(true);
        const finalTitle = isTreasureExam && !examTitle.trim().startsWith('[보물')
          ? `[보물회수] ${examTitle.trim()}`
          : examTitle.trim();

        const res = await fetch('/api/test2/exam', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: finalTitle,
            grade: examGrade,
            duration_min: isNoTimeLimit ? 0 : Math.max(0, examDuration),
            questions: extractedQuestions,
            assigned_student_ids: assignedStudentIds,
            enable_lockdown: examEnableLockdown,
            require_proof_image: examRequireProof,
            filter_chip_ids: newExamFilterChipIds,
            is_treasure_hunt: isTreasureExam,
          }),
        });

        const data = await res.json();
        if (data.success) {
          alert(`🎉 '${finalTitle}' 시험지가 성공적으로 생성되었습니다! (${assignedStudentIds.length}명 배정됨)`);
          setExamTitle('');
          setSelectedFiles([]);
          setExtractedQuestions([]);
          setExtractionDone(false);
          setAssignedStudentIds([]);
          setExamDuration(50);
          setNewExamFilterChipIds([]);
          setIsNoTimeLimit(false);
          setIsTreasureExam(false);
          setActiveTab('list');
          loadInitialData();
      } else {
        alert(`시험지 생성 실패: ${data.error}`);
      }
    } catch (e: any) {
      console.error('Failed to create exam:', e);
      alert('시험지 생성 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 시험지 삭제
  const handleDeleteExam = async (examId: string, title: string) => {
    if (!confirm(`'${title}' 시험지를 정말 삭제하시겠습니까? 배정된 학생들의 기록도 삭제됩니다.`)) return;

    try {
      const res = await fetch(`/api/test2/exam?examId=${examId}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        setExams(prev => prev.filter(e => e.id !== examId));
        alert('시험지가 삭제되었습니다.');
      } else {
        alert(`삭제 실패: ${data.error}`);
      }
    } catch (e) {
      alert('시험지 삭제 중 오류가 발생했습니다.');
    }
  };

  // ── [신규 기능 1: 시험지 다중 선택 및 일괄 작업 핸들러] ──
  const handleToggleSelectExam = (examId: string) => {
    setSelectedExamIds(prev => {
      const next = new Set(prev);
      if (next.has(examId)) next.delete(examId);
      else next.add(examId);
      return next;
    });
  };

  const handleSelectAllFilteredExams = () => {
    const filteredIds = filteredExams.map(e => e.id);
    const isAllSelected = filteredIds.length > 0 && filteredIds.every(id => selectedExamIds.has(id));
    setSelectedExamIds(prev => {
      const next = new Set(prev);
      if (isAllSelected) {
        filteredIds.forEach(id => next.delete(id));
      } else {
        filteredIds.forEach(id => next.add(id));
      }
      return next;
    });
  };

  // 일괄 학생 배정 적용
  const handleBatchAssignApply = async (mode: 'add' | 'replace' | 'clear', targetStudentIds: string[]) => {
    const targetIds = Array.from(selectedExamIds);
    if (targetIds.length === 0) return;

    try {
      setIsBatchOperating(true);

      const res = await fetch('/api/test2/exam', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'batch_assign',
          examIds: targetIds,
          mode,
          targetStudentIds,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error || '일괄 배정 실패');
      }

      const appliedCount = data.appliedCount || 0;
      const skippedPersonalCount = data.skippedPersonalCount || 0;

      if (appliedCount === 0) {
        alert('선택된 시험지가 모두 1인 전용(보물회수·오답) 시험지여서 일괄 배정이 적용되지 않았습니다.');
        return;
      }

      const updatedMap = new Map<string, ExamPaper>(
        (Array.isArray(data.updatedExams) ? data.updatedExams : []).map((ex: ExamPaper) => [ex.id, ex])
      );
      setExams(prev => prev.map(e => updatedMap.get(e.id) || e));
      setSelectedExamIds(new Set());
      const skippedNotice = skippedPersonalCount > 0 ? `\n(1인 전용 보물회수·오답 ${skippedPersonalCount}개는 보호를 위해 자동 제외됨)` : '';
      alert(`${appliedCount}개 시험지에 학생 배정이 성공적으로 반영되었습니다.${skippedNotice}`);
    } catch (err: any) {
      console.error('Batch assign error:', err);
      alert(`일괄 배정 실패: ${err?.message || err}`);
    } finally {
      setIsBatchOperating(false);
    }
  };

  // 일괄 필터칩 변경 적용
  const handleBatchChipApply = async (mode: 'add' | 'remove' | 'replace', chipIds: string[]) => {
    const targetIds = Array.from(selectedExamIds);
    if (targetIds.length === 0) return;

    try {
      setIsBatchOperating(true);

      const res = await fetch('/api/test2/exam', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'batch_chips',
          examIds: targetIds,
          mode,
          chipIds,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error || '필터칩 일괄 업데이트 실패');
      }

      const updatedMap = new Map<string, ExamPaper>(
        (Array.isArray(data.updatedExams) ? data.updatedExams : []).map((ex: ExamPaper) => [ex.id, ex])
      );
      setExams(prev => prev.map(e => updatedMap.get(e.id) || e));
      setSelectedExamIds(new Set());
      alert(`${data.appliedCount || targetIds.length}개 시험지의 필터칩이 성공적으로 업데이트되었습니다.`);
    } catch (err: any) {
      console.error('Batch chip error:', err);
      alert(`필터칩 일괄 업데이트 실패: ${err?.message || err}`);
    } finally {
      setIsBatchOperating(false);
    }
  };

  // 일괄 시험지 삭제
  const handleBatchDeleteExams = async () => {
    const targetIds = Array.from(selectedExamIds);
    if (targetIds.length === 0) return;

    const targetExams = exams.filter(e => selectedExamIds.has(e.id));
    const sampleTitles = targetExams.slice(0, 3).map(e => `'${e.title}'`).join(', ');
    const extraCount = targetExams.length > 3 ? ` 외 ${targetExams.length - 3}개` : '';

    if (!confirm(`선택한 ${targetIds.length}개의 시험지를 정말 삭제하시겠습니까?\n\n• 대상: ${sampleTitles}${extraCount}\n• 주의: 배정 및 학생 제출 기록도 함께 삭제됩니다.`)) {
      return;
    }

    try {
      setIsBatchOperating(true);
      await Promise.all(
        targetIds.map(id => fetch(`/api/test2/exam?examId=${id}`, { method: 'DELETE' }))
      );

      setExams(prev => prev.filter(e => !selectedExamIds.has(e.id)));
      setSelectedExamIds(new Set());
      alert(`선택한 ${targetIds.length}개의 시험지가 모두 삭제되었습니다.`);
    } catch (err: any) {
      console.error('Batch delete error:', err);
      alert(`일괄 삭제 중 오류가 발생했습니다: ${err?.message || err}`);
    } finally {
      setIsBatchOperating(false);
    }
  };

  // 시험지 이탈 잠금 모드 원클릭 토글
  const handleToggleExamLockdown = async (exam: ExamPaper) => {
    const nextVal = !exam.enable_lockdown;
    try {
      const res = await fetch('/api/test2/exam', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          examId: exam.id,
          enable_lockdown: nextVal,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setExams(prev => prev.map(e => e.id === exam.id ? { ...e, enable_lockdown: nextVal } : e));
      }
    } catch (e) {
      console.error(e);
    }
  };

  // 풀이 인증샷 필수 여부 원클릭 토글
  const handleToggleExamProof = async (exam: ExamPaper) => {
    const nextVal = !exam.require_proof_image;
    try {
      const res = await fetch('/api/test2/exam', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          examId: exam.id,
          require_proof_image: nextVal,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setExams(prev => prev.map(e => e.id === exam.id ? { ...e, require_proof_image: nextVal } : e));
      }
    } catch (e) {
      console.error(e);
    }
  };

  // 배정 모달 열기
  const handleOpenAssignModal = (exam: ExamPaper) => {
    setAssignModalExam(exam);
    setModalAssignedIds(exam.assigned_student_ids || []);
    setModalStudentOverrides(exam.student_overrides || {});
    setAllowMultiStudentOverride(false);
    setAssignModalGradeFilter('ALL');
    setAssignModalSearch('');
  };

  // 🌟 배정 모달 내 사용 가능한 학년 목록
  const availableAssignGrades = useMemo(() => {
    const gradeSet = new Set<string>();
    students.forEach(st => {
      if (st.grade) gradeSet.add(st.grade);
    });
    const order = ['중1', '중2', '중3', '고1', '고2', '고3'];
    const sorted = Array.from(gradeSet).sort((a, b) => {
      const idxA = order.indexOf(a);
      const idxB = order.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });
    return ['ALL', ...sorted];
  }, [students]);

  // 🌟 배정 모달 내 필터링된 학생 목록 (학년 탭 + 자유 검색어 통합 필터)
  const filteredModalStudents = useMemo(() => {
    return students.filter(st => {
      // 1. 학년 필터
      if (assignModalGradeFilter !== 'ALL' && st.grade !== assignModalGradeFilter) {
        return false;
      }
      // 2. 검색어 필터 (이름 또는 학년 부분 일치)
      if (assignModalSearch.trim()) {
        const query = assignModalSearch.trim().toLowerCase();
        const nameMatch = (st.name || '').toLowerCase().includes(query);
        const gradeMatch = (st.grade || '').toLowerCase().includes(query);
        if (!nameMatch && !gradeMatch) {
          return false;
        }
      }
      return true;
    });
  }, [students, assignModalGradeFilter, assignModalSearch]);

  // 🌟 채점 결과 수동 수정 (맞음/틀림 토글 및 실시간 재계산, 할부 세트·바퀴 지원)
  const handleOverrideQuestionGrade = async (
    questionId: string,
    currentIsCorrect: boolean,
    targetStudentId?: string,
    targetExamId?: string,
    coords?: { setIndex?: number; setRound?: number; round?: number }
  ) => {
    const sId = targetStudentId || detailStudent?.student.id;
    const activeExam = detailStudent?.exam || resultsModalExam;
    const eId = targetExamId || activeExam?.id;
    if (!sId || !eId) return null;
    const nextIsCorrect = !currentIsCorrect;

    try {
      setOverridingQuestionId(questionId);
      const res = await fetch('/api/test2/student-exams', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId: sId,
          examId: eId,
          questionId,
          isCorrect: nextIsCorrect,
          ...(coords?.setIndex !== undefined ? { setIndex: coords.setIndex } : {}),
          ...(coords?.setRound !== undefined ? { setRound: coords.setRound } : {}),
          ...(coords?.round !== undefined ? { round: coords.round } : {}),
        }),
      });

      const data = await res.json();
      if (data.success && data.submission) {
        // 1. 상세 모달 내 submission 즉시 갱신 (점수, 정답수, 오답수 자동 재계산)
        setDetailStudent(prev => prev ? { ...prev, submission: data.submission } : null);

        // 2. 부모 결과 모달의 examSubmissions 목록도 동기화
        setExamSubmissions(prev =>
          prev.map(sub =>
            (sub.student_id === sId && sub.exam_id === eId)
              ? data.submission
              : sub
          )
        );

        // 3. 전체 카드 목록의 점수 뱃지도 실시간 동기화
        setAllSubmissions(prev =>
          prev.map(sub =>
            (sub.student_id === sId && sub.exam_id === eId)
              ? data.submission
              : sub
          )
        );

        return data.submission;
      } else {
        alert(data.error || '채점 수정에 실패했습니다.');
        return null;
      }
    } catch (e) {
      console.error('Error overriding question grade:', e);
      alert('채점 수정 중 오류가 발생했습니다.');
      return null;
    } finally {
      setOverridingQuestionId(null);
    }
  };

  // 배정 모달 저장
  const handleSaveAssignment = async () => {
    if (!assignModalExam) return;
    try {
      setModalSaving(true);
      const res = await fetch('/api/test2/exam', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          examId: assignModalExam.id,
          assigned_student_ids: modalAssignedIds,
          student_overrides: modalStudentOverrides,
          allow_multi_student: allowMultiStudentOverride,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setExams(prev =>
          prev.map(e => (e.id === assignModalExam.id ? { ...e, assigned_student_ids: modalAssignedIds, student_overrides: modalStudentOverrides } : e))
        );
        alert('학생 배정이 업데이트되었습니다.');
        setAssignModalExam(null);
      } else {
        alert(`배정 실패: ${data.error}`);
      }
    } catch (e) {
      alert('배정 저장 중 오류가 발생했습니다.');
    } finally {
      setModalSaving(false);
    }
  };

  // 응시 결과 현황 모달 열기
  const handleOpenResultsModal = async (exam: ExamPaper) => {
    setResultsModalExam(exam);
    setSelectedResultStudentIds(new Set());
    setLoadingResults(true);

    // 🌟 실시간 임시 풀이 진행 데이터 로드
    fetch(`/api/test2/temp-progress?examId=${exam.id}`)
      .then(r => r.json())
      .then(d => {
        if (d.success && d.progressMap) {
          setTempProgressMap(d.progressMap);
        } else {
          setTempProgressMap({});
        }
      })
      .catch(() => setTempProgressMap({}));
    try {
      const subRes = await fetch(`/api/test2/student-exams?mode=submissions&examId=${encodeURIComponent(exam.id)}`, {
        cache: 'no-store',
      });
      const subData = await subRes.json();
      if (subData?.success && Array.isArray(subData.submissions)) {
        setExamSubmissions(subData.submissions);
      } else {
        setExamSubmissions([]);
      }
      if (subData?.success && Array.isArray(subData.resetArchives)) {
        setExamResetArchives(subData.resetArchives);
      } else {
        setExamResetArchives([]);
      }
    } catch (e) {
      console.error('Failed to load submissions:', e);
      setExamSubmissions([]);
      setExamResetArchives([]);
    } finally {
      setLoadingResults(false);
    }
  };

  // 🌟 시험지 초기화 완료 후 로컬 상태 즉시 동기화
  const handleExamResetSuccess = (result: ExamResetApiResult) => {
    const deletedSet = new Set(
      (result.deletedSubmissionKeys || []).map((k) => `${k.studentId}__${k.examId}`)
    );
    const updatedSubMap = new Map<string, any>(
      (result.updatedSubmissions || []).map((s: any) => [`${s.student_id}__${s.exam_id}`, s])
    );

    setAllSubmissions((prev) => {
      const filtered = prev.filter((s) => !deletedSet.has(`${s.student_id}__${s.exam_id}`));
      const next = filtered.map((s) => updatedSubMap.get(`${s.student_id}__${s.exam_id}`) || s);
      for (const [key, val] of updatedSubMap.entries()) {
        if (!next.some((s) => `${s.student_id}__${s.exam_id}` === key)) {
          next.push(val);
        }
      }
      return next;
    });

    setExamSubmissions((prev) => {
      const filtered = prev.filter((s) => !deletedSet.has(`${s.student_id}__${s.exam_id}`));
      const next = filtered.map((s) => updatedSubMap.get(`${s.student_id}__${s.exam_id}`) || s);
      for (const [key, val] of updatedSubMap.entries()) {
        if (
          resultsModalExam &&
          val.exam_id === resultsModalExam.id &&
          !next.some((s) => `${s.student_id}__${s.exam_id}` === key)
        ) {
          next.push(val);
        }
      }
      return next;
    });

    if (Array.isArray(result.updatedArchives) && result.updatedArchives.length > 0) {
      const archiveMap = new Map<string, any>(
        result.updatedArchives.map((a: any) => [`${a.student_id}__${a.exam_id}`, a])
      );
      const mergeArchiveList = (prev: any[], filterExamId?: string) => {
        const merged = [...prev];
        for (const [key, val] of archiveMap.entries()) {
          if (filterExamId && val.exam_id !== filterExamId) continue;
          const idx = merged.findIndex((a) => `${a.student_id}__${a.exam_id}` === key);
          if (idx !== -1) merged[idx] = val;
          else merged.push(val);
        }
        return merged;
      };
      setResetArchiveSummaries((prev) => mergeArchiveList(prev));
      if (resultsModalExam) {
        setExamResetArchives((prev) => mergeArchiveList(prev, resultsModalExam.id));
      }
    }

    if (Array.isArray(result.clearedTempPairs) && result.clearedTempPairs.length > 0) {
      setStudentTempProgressMap((prev) => {
        const next = { ...prev };
        result.clearedTempPairs.forEach((p) => {
          if (selectedStudentFilterId === p.studentId) {
            delete next[p.examId];
          }
        });
        return next;
      });
      setTempProgressMap((prev) => {
        const next = { ...prev };
        result.clearedTempPairs.forEach((p) => {
          if (resultsModalExam?.id === p.examId) {
            delete next[p.studentId];
          }
        });
        return next;
      });
    }

    if (Array.isArray(result.updatedExams) && result.updatedExams.length > 0) {
      const updatedExamMap = new Map<string, ExamPaper>(
        result.updatedExams.map((ex) => [ex.id, ex])
      );
      setExams((prev) => prev.map((ex) => updatedExamMap.get(ex.id) || ex));
      if (resultsModalExam && updatedExamMap.has(resultsModalExam.id)) {
        setResultsModalExam(updatedExamMap.get(resultsModalExam.id)!);
      }
    }

    setSelectedResultStudentIds(new Set());
    setSelectedExamIds(new Set());
  };

  // 🌟 학생 응시 상세 결과 보기 (요약 상태인 경우 전체 답안 + 초기화 이력 온디맨드 로드)
  const handleOpenStudentDetail = async (st: Student | undefined, sub: any | null, targetExam?: ExamPaper) => {
    const examToUse = targetExam || resultsModalExam;
    let studentToUse = st;
    if (!studentToUse && sub?.student_id) {
      studentToUse = students.find(s => s.id === sub.student_id);
    }
    if (!studentToUse && examToUse?.target_student_id) {
      studentToUse = students.find(s => s.id === examToUse.target_student_id);
    }
    if (!studentToUse || !examToUse) return;

    let resolvedSub = sub;
    let loadedResetArchives: any[] = [];
    const needsFullSub = Boolean(resolvedSub && !resolvedSub.answers);

    try {
      const [subRes, resetRes] = await Promise.all([
        needsFullSub
          ? fetch(`/api/test2/student-exams?mode=submissions&studentId=${encodeURIComponent(studentToUse.id)}`, {
              cache: 'no-store',
            })
              .then((r) => r.json())
              .catch(() => null)
          : Promise.resolve(null),
        fetch(`/api/test2/student-exams?mode=reset_history&studentId=${encodeURIComponent(studentToUse.id)}`, {
          cache: 'no-store',
        })
          .then((r) => r.json())
          .catch(() => null),
      ]);

      if (subRes?.success && Array.isArray(subRes.submissions)) {
        const fullMap = new Map<string, any>(subRes.submissions.map((s: any) => [s.exam_id, s]));
        setAllSubmissions(prev => prev.map(s => (s.student_id === studentToUse!.id ? (fullMap.get(s.exam_id) || s) : s)));
        resolvedSub = fullMap.get(examToUse.id) || resolvedSub;
      }

      if (resetRes?.success && Array.isArray(resetRes.archives)) {
        loadedResetArchives = resetRes.archives;
      }
    } catch (err) {
      console.error('Failed to load full submission detail / reset history:', err);
    }

    if (!resolvedSub && loadedResetArchives.length === 0) return;

    setDetailStudent({
      student: studentToUse,
      submission: resolvedSub,
      exam: examToUse,
      resetArchives: loadedResetArchives,
    });
  };

  // 1-1. 쌍둥이 데이터 로드
  const loadTwins = async () => {
    try {
      const res = await fetch('/api/test2/twins');
      const data = await res.json();
      if (data.success && data.store) {
        setTwinStore(data.store);
      }
    } catch (e) {
      console.error('Failed to load twin store in exammgr:', e);
    }
  };

  // 🌟 특정 문항에 연결된 모든 쌍둥이 목록(1차, 2차...) 조회 헬퍼
  const getAllAvailableTwinsForQuestion = (q: ExamQuestion): Array<{ roundName: string; item: TwinQuestionItem }> => {
    if (!twinStore) return [];
    const qNum = q.question_number ?? parseQuestionNumber(q);
    if (!qNum || isNaN(qNum)) return [];

    let matchedFolderData = null;
    const qFolder = (q.folder_name || '').trim();
    const isSimpleRound = /^\d+\s*차$/i.test(qFolder) || /^\d+\s*회$/i.test(qFolder);

    for (const fData of Object.values(twinStore.folders || {})) {
      if (!fData.rounds) continue;

      const twinPath = (fData.parent_folder_path || '').trim();

      // 단순 "1차", "2차"처럼 1단어 회차명인 경우:
      // twinPath(예: "수학 모의평가 > 2차")에 상위 폴더가 명시되어 있다면,
      // q의 컨텍스트에 그 상위 폴더명이 포함되어 있는지 검증 (다른 학교/교재의 1차/2차와 오매칭 방지)
      if (isSimpleRound && twinPath) {
        const qContext = `${q.name || ''} ${q.display_name || ''} ${q.folder_name || ''}`;
        const twinParts = twinPath.split(/\s*>\s*/).filter(Boolean);
        const parentName = twinParts.length >= 2 ? twinParts[twinParts.length - 2] : '';
        if (parentName && !qContext.includes(parentName)) {
          continue; // 다른 상위 폴더이므로 제외
        }
      }

      if (
        fData.parent_folder_name === q.folder_name ||
        (q.folder_name && fData.parent_folder_name.includes(q.folder_name)) ||
        (q.folder_name && fData.parent_folder_path && fData.parent_folder_path.includes(q.folder_name)) ||
        (q.name && fData.parent_folder_name.includes(q.name))
      ) {
        matchedFolderData = fData;
        break;
      }
    }

    if (!matchedFolderData || !matchedFolderData.rounds) return [];

    const available: Array<{ roundName: string; item: TwinQuestionItem }> = [];
    Object.entries(matchedFolderData.rounds).forEach(([rName, rData]) => {
      const it = rData.items?.find(item => item.question_number === qNum);
      if (it) {
        available.push({ roundName: rName, item: it });
      }
    });

    available.sort((a, b) => parseRoundNumber(a.roundName) - parseRoundNumber(b.roundName));
    return available;
  };

  // 🌟 전략(미응시 우선 / 특정 회차 지정 / 오답률 높은 순)과 수동 오버라이드를 반영한 쌍둥이 문항 매칭
  const getAssignedTwinForQuestion = (
    q: ExamQuestion,
    studentId: string,
    strategy: 'unsolved' | 'specific_round' | 'lowest_accuracy',
    specificRoundName: string,
    overrides?: Record<string, { roundName: string; item: TwinQuestionItem } | 'original'>
  ): { roundName: string; item: TwinQuestionItem } | null => {
    // 1. 개별 문항 수동 변경(오버라이드)이 있는 경우 최우선 적용
    if (overrides && overrides[q.id] !== undefined) {
      const ov = overrides[q.id];
      if (ov === 'original') return null; // 원본으로 강제 지정
      return ov;
    }

    const availableTwins = getAllAvailableTwinsForQuestion(q);
    if (availableTwins.length === 0) return null;

    // 전략 A: 특정 회차 지정 (예: '1차만', '2차만', 'random')
    if (strategy === 'specific_round') {
      if (specificRoundName === 'random') {
        const randIdx = Math.floor(Math.random() * availableTwins.length);
        return availableTwins[randIdx];
      }
      const matched = availableTwins.find(at => at.roundName === specificRoundName);
      if (matched) return matched;
      return availableTwins[0];
    }

    // 전략 B: 오답률 높은 쌍둥이 우선 (전체 제출 이력 정답률 분석)
    if (strategy === 'lowest_accuracy') {
      const stats = availableTwins.map(at => {
        let totalAttempts = 0;
        let correctAttempts = 0;
        exams.forEach(ex => {
          ex.questions?.forEach(eq => {
            if ((eq as any).drive_id === at.item.drive_id || (eq as any).solution_drive_id === at.item.solution_drive_id) {
              allSubmissions.forEach((sub: any) => {
                if (sub.exam_id === ex.id && sub.answers?.[eq.id]) {
                  totalAttempts++;
                  if (sub.answers[eq.id].is_correct) correctAttempts++;
                }
              });
            }
          });
        });
        const accuracy = totalAttempts > 0 ? correctAttempts / totalAttempts : 0.5;
        return { ...at, accuracy, totalAttempts };
      });
      stats.sort((a, b) => a.accuracy - b.accuracy);
      return stats[0];
    }

    // 전략 C (기본): 미응시 우선 자동 승급
    const qNum = q.question_number ?? parseQuestionNumber(q);
    const solvedTwinRounds = new Set<string>();
    exams.forEach(ex => {
      if (ex.assigned_student_ids?.includes(studentId)) {
        ex.questions?.forEach(eq => {
          if (
            (eq as any).parent_question_id === q.id ||
            ((eq as any).is_twin && eq.question_number === qNum && (eq as any).folder_name === q.folder_name)
          ) {
            if ((eq as any).twin_round) {
              solvedTwinRounds.add((eq as any).twin_round);
            }
          }
        });
      }
    });

    const unSolved = availableTwins.find(at => !solvedTwinRounds.has(at.roundName));
    if (unSolved) return unSolved;

    return availableTwins[availableTwins.length - 1];
  };

  // 🌟 오답 맞춤 시험지 생성 모달 열기 (요약 데이터인 경우 전체 답안 단건 로드)
  const handleCreateWrongExam = async (
    st: Student | undefined,
    sub: any,
    targetExam?: ExamPaper,
    options?: {
      selectedQuestions?: ExamQuestion[];
      linkedTreasureTemplateId?: string;
    }
  ) => {
    const examToUse = targetExam || detailStudent?.exam || resultsModalExam;
    const hasCustomSelection = Boolean(options?.selectedQuestions && options.selectedQuestions.length > 0);
    if (!st || !examToUse || (!sub && !hasCustomSelection)) return;

    let resolvedSub = sub;
    if (!hasCustomSelection && resolvedSub && !resolvedSub.answers) {
      try {
        const res = await fetch(
          `/api/test2/student-exams?mode=submission_detail&studentId=${encodeURIComponent(st.id)}&examId=${encodeURIComponent(examToUse.id)}`,
          { cache: 'no-store' }
        );
        const data = await res.json();
        if (data?.success && data.submission) {
          resolvedSub = data.submission;
        }
      } catch (err) {
        console.error('Failed to fetch submission detail for wrong exam:', err);
      }
    }

    let wrongQuestions: ExamQuestion[] = [];
    if (hasCustomSelection && options?.selectedQuestions) {
      wrongQuestions = options.selectedQuestions;
    } else {
      // 틀린 문항 필터링 (할부·누적 모드 시 미응시 세트 문항이 오답으로 오인되지 않도록 안전 필터)
      const extracted = getEffectiveWrongQuestionsForExam(examToUse, resolvedSub);
      wrongQuestions = extracted.wrongQuestions;

      if (wrongQuestions.length === 0) {
        if (extracted.isInstallment && extracted.hasUnattemptedSets) {
          alert(
            `🧩 '${st.name}' 학생은 현재까지 응시한 ${extracted.totalAttemptedCount}문항을 모두 정답 처리했습니다!\n(아직 풀지 않은 남은 할부 세트가 있어 추가 보물회수 대상 오답이 없습니다.)`
          );
        } else {
          alert(`🎉 '${st.name}' 학생은 모든 문제를 맞혔거나 틀린 문항이 없습니다!`);
        }
        return;
      }
    }

    const recommendedMin = Math.max(10, wrongQuestions.length * 3);

    setWrongExamModal({
      student: st,
      submission: resolvedSub,
      exam: examToUse,
      wrongQuestions,
    });
    setWrongExamMode('twin'); // 기본값: 쌍둥이(변형) 문제 모드
    setTwinStrategy('unsolved'); // 기본값: 미응시 우선 자동 승급
    setSelectedSpecificRound('1차');
    setTwinQuestionOverrides({});
    setWrongExamDurationMode('auto');
    setWrongExamCustomMinutes(recommendedMin);
    setWrongExamRemindPopup(false);
    setChangingTwinQuestionId(null);
    setInstallmentSetRounds({});
    setInstallmentSetStartDurations({});
    setInstallmentUniformStartInput(Math.max(5, Math.min(60, Math.round((recommendedMin * Math.min(installmentChunkSize, wrongQuestions.length)) / Math.max(1, wrongQuestions.length)))));
    setInstallmentManualSetDurations({});

    // 선별 템플릿에서 생성 설정 연동 옵션이 켜져 있으면 해당 생성 템플릿 자동 적용
    if (options?.linkedTreasureTemplateId) {
      const linkedTpl = treasureTemplates.find((t) => t.id === options.linkedTreasureTemplateId);
      if (linkedTpl) {
        setTreasureEnabled(true);
        applyTreasureTemplate(linkedTpl);
      }
    }
  };

  // 🌟 맞춤 오답 시험지 실제 생성 및 배정
  const handleConfirmCreateWrongExam = async () => {
    if (!wrongExamModal) return;
    const { student, exam, wrongQuestions } = wrongExamModal;

    try {
      setCreatingWrongExamModal(true);

      let finalQuestions: ExamQuestion[] = [];
      let examTitle = '';

      // 🏷️ 원본 제목에서 중복된 [오답], (학생이름) 완전 정제 및 N회차 자동 증분
      const parsedTitle = parseExamRoundAndBaseTitle(exam.title);
      const currentRound = exam.wrong_round || parsedTitle.currentRound;
      const nextRound = currentRound > 0 ? currentRound + 1 : 1;
      const cleanBase = parseExamRoundAndBaseTitle(exam.base_exam_title || exam.title).cleanBaseTitle;

      if (treasureEnabled) {
        if (wrongExamMode === 'twin') {
          examTitle = `[보물회수 ${nextRound}회차·쌍둥이] ${cleanBase}`;
        } else {
          examTitle = `[보물회수 ${nextRound}회차] ${cleanBase}`;
        }
      } else if (wrongExamMode === 'twin') {
        examTitle = `[오답 ${nextRound}회차·쌍둥이] ${cleanBase}`;
      } else {
        examTitle = `[오답 ${nextRound}회차] ${cleanBase}`;
      }

      const buildTwinExamQuestion = (
        baseQ: ExamQuestion,
        twinRound: string,
        twinItem: TwinQuestionItem,
        id: string,
        parentQuestionId: string
      ): ExamQuestion => {
        const rawAns = String(twinItem.raw_answer || twinItem.answer || baseQ.raw_answer || '').trim();
        let ans = String(twinItem.answer || baseQ.answer || '').trim();
        const circledMatches = ans.match(/[①②③④⑤❶❷❸❹❺]/g) || [];
        const isSingleCircled = circledMatches.length === 1 && !/\([1-9]\)/.test(ans);
        if (isSingleCircled) {
          ans = normalizeCircledNumber(circledMatches[0]);
        }
        const subQs = detectSubQuestions(rawAns);
        const qType = detectQuestionType(ans, rawAns, subQs, isSingleCircled);

        return {
          ...baseQ,
          id,
          name: `[${twinRound} 쌍둥이] ${baseQ.name}`,
          image_url: twinItem.image_url || (twinItem.question_html ? '' : baseQ.image_url),
          question_html: twinItem.question_html || undefined,
          answer: ans,
          raw_answer: rawAns,
          solution_drive_id: twinItem.solution_drive_id || baseQ.solution_drive_id,
          question_type: qType,
          is_descriptive: qType === 'DESCRIPTIVE',
          sub_questions: subQs.length > 0 ? subQs : undefined,
          // 원본 문항에 주입되어 있던 객관식 보기가 새 쌍둥이 문제로 잘못 이월되지 않도록 초기화
          choices: undefined,
          original_short_answer: undefined,
          is_twin: true,
          twin_round: twinRound,
          parent_question_id: parentQuestionId,
        };
      };

      if (wrongExamMode === 'twin') {
        finalQuestions = wrongQuestions.map(q => {
          const assignedTwin = getAssignedTwinForQuestion(
            q,
            student.id,
            twinStrategy,
            selectedSpecificRound,
            twinQuestionOverrides
          );
          if (assignedTwin) {
            return buildTwinExamQuestion(
              q,
              assignedTwin.roundName,
              assignedTwin.item,
              `twin_${assignedTwin.item.drive_id}_${Date.now()}`,
              q.id
            );
          }
          // 쌍둥이가 없는 문항은 원본 문제로 출제 (Fallback)
          return q;
        });
      } else {
        finalQuestions = [...wrongQuestions];
      }

      // 시험 제한 시간 계산
      const finalDuration = wrongExamDurationMode === 'unlimited' ? 0 : Math.max(1, wrongExamCustomMinutes);

      // 🧩 할부·누적 보물회수 세트 플랜 및 (선택 시) 리콜용 다음 차수 쌍둥이 문항 준비
      let installmentPayload: TreasureConfig['installment'] = undefined;
      let effectiveTotalRounds = Math.max(1, treasureRounds);

      if (treasureEnabled && installmentEnabled) {
        const resolvedSetManualMap: Record<number, number[]> | undefined =
          treasureTimeMode === 'manual' && finalDuration > 0
            ? Object.fromEntries(
                installmentPreview.sets.map(s => [s.setIndex, s.roundDurations])
              )
            : undefined;

        const setsPlan = buildInstallmentPlan(
          finalQuestions.map(q => q.id),
          {
            chunkSize: installmentChunkSize,
            defaultRoundsPerSet: installmentDefaultRounds,
            setRoundsOverrides: installmentSetRounds,
            recallMode: installmentRecallMode,
            recallPoolCount: installmentRecallPoolCount,
            setStartDurations: finalDuration > 0 ? installmentSetStartDurations : undefined,
            setManualDurations: resolvedSetManualMap,
          }
        );
        effectiveTotalRounds = Math.max(1, getInstallmentTotalRounds(setsPlan));

        const recallVariantQuestions: Record<string, any> = {};
        if (wrongExamMode === 'twin' && installmentRecallTwinMode === 'next_twin') {
          wrongQuestions.forEach((origQ, idx) => {
            const mainFinalQ = finalQuestions[idx];
            if (!mainFinalQ) return;
            const availableTwins = getAllAvailableTwinsForQuestion(origQ);
            const nextVariant = availableTwins.find(at => at.roundName !== mainFinalQ.twin_round);
            if (nextVariant) {
              recallVariantQuestions[mainFinalQ.id] = buildTwinExamQuestion(
                origQ,
                nextVariant.roundName,
                nextVariant.item,
                `recall_twin_${nextVariant.item.drive_id}_${mainFinalQ.id}`,
                mainFinalQ.id
              );
            }
          });
        }

        installmentPayload = {
          enabled: true,
          chunk_size: Math.max(1, installmentChunkSize),
          default_rounds_per_set: Math.max(1, installmentDefaultRounds),
          recall_mode: installmentRecallMode,
          recall_pool_count: Math.max(1, installmentRecallPoolCount),
          recall_twin_mode: installmentRecallTwinMode,
          unlock_mode: installmentUnlockMode,
          show_recall_badge: installmentShowRecallBadge,
          sets: setsPlan,
          recall_variant_questions: Object.keys(recallVariantQuestions).length > 0 ? recallVariantQuestions : undefined,
        };
      }

      const normalizedManualDurations =
        treasureEnabled && !installmentEnabled && treasureTimeMode === 'manual' && finalDuration > 0
          ? Array.from({ length: Math.min(12, effectiveTotalRounds) }, (_, idx) =>
              treasureManualDurations[idx] && treasureManualDurations[idx] > 0
                ? treasureManualDurations[idx]
                : calculateRoundDuration(finalDuration, idx + 1, 'percent', treasurePercentReduction)
            )
          : undefined;

      const treasureConfigPayload: TreasureConfig | undefined = treasureEnabled ? {
        enabled: true,
        total_rounds: effectiveTotalRounds,
        enable_shuffle: treasureShuffle,
        time_attack_mode: treasureTimeMode,
        base_duration_min: finalDuration,
        percent_reduction: treasurePercentReduction,
        manual_durations: normalizedManualDurations,
        variable_reductions: treasureTimeMode === 'variable_percent' ? treasureVariableReductions : undefined,
        installment: installmentPayload,
      } : undefined;

      const res = await fetch('/api/test2/exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: examTitle,
          grade: exam.grade,
          duration_min: finalDuration,
          questions: finalQuestions,
          assigned_student_ids: [student.id],
          is_wrong_review: true,
          is_treasure_hunt: treasureEnabled,
          is_twin_variant: wrongExamMode === 'twin',
          wrong_exam_mode: wrongExamMode,
          treasure_config: treasureConfigPayload,
          parent_exam_id: exam.id,
          remind_popup: wrongExamRemindPopup,
          wrong_round: nextRound,
          base_exam_title: cleanBase,
          target_student_name: student.name,
          target_student_id: student.id,
        }),
      });

      const data = await res.json();
      if (data.success) {
        alert(
          `🎉 '${student.name}' 학생의 ${treasureEnabled ? '💎 보물회수 ' : ''}${wrongExamMode === 'twin' ? '쌍둥이 변형 ' : ''}시험지(${finalQuestions.length}문항)가 성공적으로 생성 및 배정되었습니다!\n학생 화면의 [${treasureEnabled ? '💎 보물회수' : '오답 시험지'}] 탭에서 응시할 수 있습니다.`
        );
        setWrongExamModal(null);
        setDetailStudent(null);
        loadInitialData();
      } else {
        alert(`오답 시험지 생성 실패: ${data.error}`);
      }
    } catch (e: any) {
      console.error('Failed to create wrong exam:', e);
      alert('오답 시험지 생성 중 오류가 발생했습니다.');
    } finally {
      setCreatingWrongExamModal(false);
    }
  };

  // 학생 필터링
  const filteredStudents = useMemo(() => {
    if (studentGradeFilter === 'ALL') return students;
    return students.filter(s => s.grade.includes(studentGradeFilter));
  }, [students, studentGradeFilter]);

  // 🌟 [선택된 학생 통계] 학생 요약 배너에 표시할 정보 계산
  const selectedStudentStats = useMemo(() => {
    if (selectedStudentFilterId === 'ALL') return null;
    const st = students.find(s => s.id === selectedStudentFilterId);
    if (!st) return null;

    const assignedExams = exams.filter(e => e.assigned_student_ids?.includes(selectedStudentFilterId));
    const subs = allSubmissions.filter(s => s.student_id === selectedStudentFilterId);
    const completedCount = assignedExams.filter(e => subs.some(s => s.exam_id === e.id)).length;
    
    // 🌟 [신규] 풀이 중인 시험지 개수 집계!
    const inProgressCount = assignedExams.filter(e => {
      const isCompleted = subs.some(s => s.exam_id === e.id);
      if (isCompleted) return false;
      const prog = studentTempProgressMap[e.id];
      return prog && (prog.answered_count || 0) > 0;
    }).length;

    const uncompletedCount = Math.max(0, assignedExams.length - completedCount - inProgressCount);
    
    // 평균 점수
    const completedSubs = subs.filter(s => assignedExams.some(e => e.id === s.exam_id));
    const avgScore = completedSubs.length > 0
      ? Math.round(completedSubs.reduce((acc, cur) => acc + (cur.score ?? 0), 0) / completedSubs.length)
      : null;

    // 오답 시험지 완수율
    const wrongExams = assignedExams.filter(e => e.is_wrong_review || e.title.startsWith('[오답]'));
    const completedWrongCount = wrongExams.filter(e => subs.some(s => s.exam_id === e.id)).length;
    const wrongCompletionRate = wrongExams.length > 0 ? Math.round((completedWrongCount / wrongExams.length) * 100) : null;

    return {
      student: st,
      totalAssigned: assignedExams.length,
      completedCount,
      inProgressCount,
      uncompletedCount,
      avgScore,
      wrongTotal: wrongExams.length,
      wrongCompletionRate,
    };
  }, [selectedStudentFilterId, students, exams, allSubmissions, studentTempProgressMap]);

  // 🌟 [사용자 요청] 필터링 및 다중 정렬된 시험지 목록
  const filteredExams = useMemo(() => {
    const list = exams.filter(exam => {
      // 1. 텍스트 검색어 필터 (시험지 이름 매칭)
      if (appliedExamSearch.trim()) {
        const query = appliedExamSearch.trim().toLowerCase();
        if (!exam.title.toLowerCase().includes(query)) {
          return false;
        }
      }

      // 2. 학년 필터
      if (examListGradeFilter !== 'ALL') {
        if (exam.grade !== examListGradeFilter) {
          return false;
        }
      }

      // 3. 학생 필터 (특정 학생 선택 시 해당 학생에게 배정된 시험지만)
      if (selectedStudentFilterId !== 'ALL') {
        if (!exam.assigned_student_ids || !exam.assigned_student_ids.includes(selectedStudentFilterId)) {
          return false;
        }
      }

      // 4. 필터칩 (분류) 다중 선택 & 미분류 필터
      const isWrong = !!exam.is_wrong_review || exam.title.startsWith('[오답]');
      if (isUncategorizedFilter) {
        // 미분류: 커스텀 필터칩이 하나도 지정되지 않은 시험지만 통과
        const hasCustomChips = Array.isArray(exam.filter_chip_ids) && exam.filter_chip_ids.length > 0;
        if (hasCustomChips) return false;
      } else if (selectedFilterChipIds.length > 0) {
        const matchChip = (chipId: string) => {
          if (chipId === 'chip_default_normal') {
            return !isWrong;
          } else if (chipId === 'chip_default_wrong') {
            return isWrong;
          } else {
            return Array.isArray(exam.filter_chip_ids) && exam.filter_chip_ids.includes(chipId);
          }
        };

        if (filterMatchMode === 'AND') {
          // 🎯 AND: 선택된 모든 필터 조건을 만족해야 함
          if (!selectedFilterChipIds.every(matchChip)) return false;
        } else {
          // 📚 OR: 선택된 필터 조건 중 하나라도 만족하면 통과
          if (!selectedFilterChipIds.some(matchChip)) return false;
        }
      }

      // 5. '푼 것만 보기' (solved_only) 필터
      if (examSortOption === 'solved_only') {
        if (selectedStudentFilterId !== 'ALL') {
          const hasSub = allSubmissions.some(s => s.exam_id === exam.id && s.student_id === selectedStudentFilterId);
          if (!hasSub) return false;
        } else {
          const hasAnySub = allSubmissions.some(s => s.exam_id === exam.id);
          if (!hasAnySub) return false;
        }
      }

      return true;
    });

    // 🌟 정렬 적용
    list.sort((a, b) => {
      if (examSortOption === 'latest') {
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }

      if (examSortOption === 'unsolved_first') {
        if (selectedStudentFilterId !== 'ALL') {
          const aSolved = allSubmissions.some(s => s.exam_id === a.id && s.student_id === selectedStudentFilterId);
          const bSolved = allSubmissions.some(s => s.exam_id === b.id && s.student_id === selectedStudentFilterId);
          if (!aSolved && bSolved) return -1;
          if (aSolved && !bSolved) return 1;
        } else {
          const aSubCount = allSubmissions.filter(s => s.exam_id === a.id).length;
          const bSubCount = allSubmissions.filter(s => s.exam_id === b.id).length;
          const aUnsolved = (a.assigned_student_ids?.length || 0) - aSubCount;
          const bUnsolved = (b.assigned_student_ids?.length || 0) - bSubCount;
          if (aUnsolved !== bUnsolved) return bUnsolved - aUnsolved;
        }
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }

      if (examSortOption === 'score_desc' || examSortOption === 'score_asc') {
        const getScore = (exam: ExamPaper) => {
          if (selectedStudentFilterId !== 'ALL') {
            const sub = allSubmissions.find(s => s.exam_id === exam.id && s.student_id === selectedStudentFilterId);
            return sub ? (sub.score ?? 0) : -1;
          }
          const subs = allSubmissions.filter(s => s.exam_id === exam.id);
          if (subs.length === 0) return -1;
          const sum = subs.reduce((acc, cur) => acc + (cur.score ?? 0), 0);
          return sum / subs.length;
        };

        const scoreA = getScore(a);
        const scoreB = getScore(b);
        if (examSortOption === 'score_desc') return scoreB - scoreA;
        return scoreA - scoreB;
      }

      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    return list;
  }, [
    exams,
    appliedExamSearch,
    examListGradeFilter,
    selectedStudentFilterId,
    selectedFilterChipIds,
    filterMatchMode,
    isUncategorizedFilter,
    examSortOption,
    allSubmissions,
  ]);

  // 🏷️ 필터칩 토글 (다중 선택 ↔ 해제)
  const handleToggleFilterChip = (chipId: string) => {
    setIsUncategorizedFilter(false);
    setActivePresetId(null);
    setSelectedFilterChipIds(prev => 
      prev.includes(chipId) ? prev.filter(id => id !== chipId) : [...prev, chipId]
    );
  };

  // 🏷️ '전체' 선택 (모든 필터칩 해제)
  const handleSelectAllFilter = () => {
    setSelectedFilterChipIds([]);
    setIsUncategorizedFilter(false);
    setActivePresetId(null);
  };

  // 🏷️ '미분류' 토글
  const handleToggleUncategorized = () => {
    setSelectedFilterChipIds([]);
    setActivePresetId(null);
    setIsUncategorizedFilter(prev => !prev);
  };

  // ⭐ 즐겨찾기 프리셋 적용
  const handleApplyPreset = (preset: FilterPreset) => {
    setIsUncategorizedFilter(false);
    setSelectedFilterChipIds(preset.chip_ids);
    setFilterMatchMode(preset.match_mode || 'AND');
    setActivePresetId(preset.id);
  };

  // 🌟 시험지 카드에서 미완료 리마인드 팝업 토글
  const handleToggleRemindPopup = async (exam: ExamPaper) => {
    try {
      const nextVal = !exam.remind_popup;
      const res = await fetch('/api/test2/exam', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          examId: exam.id,
          remind_popup: nextVal,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setExams(prev => prev.map(e => e.id === exam.id ? { ...e, remind_popup: nextVal } : e));
      } else {
        alert(`알림 설정 변경 실패: ${data.error}`);
      }
    } catch (e: any) {
      alert(`오류: ${e.message}`);
    }
  };

  // ⏱️ 시험지 통합 수정 모달 열기 (제목 + 시간 + 필터칩)
  const handleOpenDurationModal = (exam: ExamPaper) => {
    setDurationModalExam(exam);
    setEditTitleValue(exam.title || '');
    const d = exam.duration_min;
    if (typeof d === 'number' && d <= 0) {
      setEditIsNoLimit(true);
      setEditDurationValue(50);
    } else {
      setEditIsNoLimit(false);
      setEditDurationValue(typeof d === 'number' && d > 0 ? d : 50);
    }
    setEditFilterChipIds(Array.isArray(exam.filter_chip_ids) ? [...exam.filter_chip_ids] : []);
  };

  // ⏱️ 시험지 정보 통합 저장 핸들러 (제목 + 시간 + 필터칩)
  const handleSaveDuration = async () => {
    if (!durationModalExam) return;
    if (!editTitleValue.trim()) {
      alert('시험지 제목을 입력해주세요.');
      return;
    }
    const finalDuration = editIsNoLimit ? 0 : Math.max(1, editDurationValue);
    const finalTitle = editTitleValue.trim();

    try {
      setIsSavingDuration(true);
      const res = await fetch('/api/test2/exam', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          examId: durationModalExam.id,
          title: finalTitle,
          duration_min: finalDuration,
          filter_chip_ids: editFilterChipIds,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setExams(prev =>
          prev.map(e =>
            e.id === durationModalExam.id
              ? {
                  ...e,
                  title: finalTitle,
                  duration_min: finalDuration,
                  filter_chip_ids: editFilterChipIds,
                  treasure_config: e.treasure_config
                    ? { ...e.treasure_config, base_duration_min: finalDuration }
                    : e.treasure_config,
                }
              : e
          )
        );
        if (assignModalExam && assignModalExam.id === durationModalExam.id) {
          setAssignModalExam(prev =>
            prev
              ? {
                  ...prev,
                  title: finalTitle,
                  duration_min: finalDuration,
                  filter_chip_ids: editFilterChipIds,
                  treasure_config: prev.treasure_config
                    ? { ...prev.treasure_config, base_duration_min: finalDuration }
                    : prev.treasure_config,
                }
              : null
          );
        }
        setDurationModalExam(null);
      } else {
        alert(`수정 실패: ${data.error || '알 수 없는 오류'}`);
      }
    } catch (e: any) {
      console.error(e);
      alert(`수정 중 오류가 발생했습니다: ${e.message}`);
    } finally {
      setIsSavingDuration(false);
    }
  };

  // 돋보기 버튼 클릭 또는 Enter 검색 실행
  const handleExecuteSearch = () => {
    setAppliedExamSearch(examSearchInput);
  };

  // 필터 초기화
  const handleResetExamFilters = () => {
    setExamSearchInput('');
    setAppliedExamSearch('');
    setExamListGradeFilter('ALL');
    setSelectedStudentFilterId('ALL');
    setExamSortOption('latest');
    setExamListTypeFilter('ALL');
    setSelectedFilterChipIds([]);
    setIsUncategorizedFilter(false);
    setActivePresetId(null);
    setFilterMatchMode('AND');
  };

  return (
    <div className="p-8 max-w-[1600px] mx-auto space-y-8 animate-in fade-in duration-500">
      
      {/* 1. 상단 타이틀 헤더 & 탭 스위처 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <div className="flex items-center gap-3 mb-2 flex-wrap">
            <div className="w-10 h-10 bg-violet-600 text-white rounded-xl flex items-center justify-center font-black shadow-lg shadow-violet-200">
              <FileCheck size={22} />
            </div>
            <h1 className="text-2xl font-black text-slate-800 tracking-tight">
              테스트 관리
            </h1>
            <span className="text-xs px-2.5 py-1 bg-violet-50 text-violet-700 border border-violet-200 rounded-full font-bold">
              시험지 제작 및 배정 센터
            </span>

            {/* 🌟 [사용자 요청] 왼쪽위 테스트관리(시험지 제작 및 배정센터) 글자 옆 [실시간 모니터링] 메뉴 */}
            <button
              onClick={() => {
                if (onNavigate) onNavigate('monitoring');
                else setActiveTab('proctor');
              }}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-black transition-all shadow-sm ${
                activeTab === 'proctor'
                  ? 'bg-rose-600 text-white shadow-rose-200 ring-2 ring-rose-400 scale-105'
                  : 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 hover:scale-105'
              }`}
            >
              <ShieldAlert size={14} className={activeTab === 'proctor' ? 'animate-bounce' : 'text-rose-500'} />
              <span>실시간 모니터링</span>
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
            </button>

            {/* 🌟 서술형 채점 검토 버튼 */}
            <button
              onClick={() => setIsGradingModalOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-black transition-all shadow-sm bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100 hover:scale-105 cursor-pointer"
            >
              <Sparkles size={14} className="text-amber-600" />
              <span>서술형 채점 검토</span>
            </button>
          </div>
          <p className="text-sm font-medium text-slate-500">
            [테스트자료 관리]에서 선별·구축된 시험 DB에서 문제를 골라 맞춤 시험지를 제작하고 학생들에게 배정합니다.
          </p>
        </div>

        {/* 탭 전환 버튼 */}
        <div className="flex items-center gap-1.5 bg-slate-100 p-1.5 rounded-2xl flex-wrap">
          <button
            onClick={() => setActiveTab('list')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black transition-all ${
              activeTab === 'list'
                ? 'bg-white text-violet-700 shadow-sm scale-[1.02]'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileCheck size={16} />
            시험지 목록 ({exams.length})
          </button>
          <button
            onClick={() => setActiveTab('bundle')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black transition-all ${
              activeTab === 'bundle'
                ? 'bg-white text-violet-700 shadow-sm scale-[1.02]'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Layers size={16} />
            시험지 묶음 [카트리지]
          </button>
          <button
            onClick={() => setActiveTab('create')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black transition-all ${
              activeTab === 'create'
                ? 'bg-violet-600 text-white shadow-md shadow-violet-200 scale-[1.02]'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Plus size={16} strokeWidth={3} />
            새 시험지 만들기
          </button>
          <button
            onClick={() => {
              if (onNavigate) onNavigate('monitoring');
              else setActiveTab('proctor');
            }}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black transition-all ${
              activeTab === 'proctor'
                ? 'bg-rose-600 text-white shadow-md shadow-rose-200 scale-[1.02]'
                : 'text-rose-600 hover:text-rose-700 hover:bg-rose-50'
            }`}
          >
            <ShieldAlert size={16} />
            실시간 모니터링
          </button>
        </div>
      </div>

      {/* 2. 탭 1: 시험지 목록 */}
      {activeTab === 'list' && (
        <div className="space-y-6">
          {/* 🌟 [사용자 요청] 시험지 목록 상단 필터링 바 (학년별 필터 + 학생 필터 + 정렬 + 검색 + 종류 필터) */}
          {exams.length > 0 && (
            <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                {/* 왼쪽: 학년별 필터 버튼 칩 */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs font-black text-slate-500 mr-1">학년:</span>
                  {['ALL', '고1', '고2', '고3', '중1', '중2', '중3'].map(grade => {
                    const isSelected = examListGradeFilter === grade;
                    return (
                      <button
                        key={grade}
                        onClick={() => {
                          setExamListGradeFilter(grade);
                          setSelectedStudentFilterId('ALL');
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-violet-600 text-white shadow-md shadow-violet-200 scale-105'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {grade === 'ALL' ? '전체 학년' : grade}
                      </button>
                    );
                  })}
                </div>

                {/* 오른쪽: 정렬 드롭다운 & 텍스트 검색 입력창 */}
                <div className="flex items-center gap-2 max-w-md w-full lg:w-auto flex-wrap sm:flex-nowrap">
                  {/* 🌟 정렬 드롭다운 */}
                  <div className="relative">
                    <select
                      value={examSortOption}
                      onChange={e => setExamSortOption(e.target.value as any)}
                      className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-violet-200 cursor-pointer"
                    >
                      <option value="latest">🕒 최신순</option>
                      <option value="unsolved_first">⏳ 안 푼 것 우선</option>
                      <option value="solved_only">✅ 푼 것만 보기</option>
                      <option value="score_desc">🏆 점수 높은순</option>
                      <option value="score_asc">📉 점수 낮은순 (취약 우선)</option>
                    </select>
                  </div>

                  <div className="relative flex-1 lg:w-60">
                    <input
                      type="text"
                      value={examSearchInput}
                      onChange={e => setExamSearchInput(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          handleExecuteSearch();
                        }
                      }}
                      placeholder="시험지 이름 입력..."
                      className="w-full pl-3.5 pr-8 py-2 text-xs font-bold rounded-xl border border-slate-200 focus:outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-100 transition-all bg-slate-50 focus:bg-white"
                    />
                    {examSearchInput && (
                      <button
                        onClick={() => {
                          setExamSearchInput('');
                          setAppliedExamSearch('');
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  <button
                    onClick={handleExecuteSearch}
                    className="px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white rounded-xl text-xs font-black shadow-md shadow-violet-200 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
                    title="시험지 이름으로 검색"
                  >
                    <Search size={14} />
                    <span>검색</span>
                  </button>
                </div>
              </div>

              {/* 🌟 [사용자 요청] 학년 선택 시 해당 학년 소속 학생 목록 2단계 필터 칩 */}
              {examListGradeFilter !== 'ALL' && (
                <div className="flex items-center gap-1.5 flex-wrap pt-3 border-t border-slate-100">
                  <span className="text-[11px] font-black text-indigo-600 mr-1 flex items-center gap-1">
                    <Users size={13} />
                    <span>{examListGradeFilter} 학생:</span>
                  </span>

                  <button
                    type="button"
                    onClick={() => setSelectedStudentFilterId('ALL')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      selectedStudentFilterId === 'ALL'
                        ? 'bg-indigo-600 text-white shadow-xs font-black'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    전체 보기
                  </button>

                  {students
                    .filter(st => st.grade === examListGradeFilter)
                    .map(st => {
                      const isSelected = selectedStudentFilterId === st.id;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => setSelectedStudentFilterId(st.id)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-xs scale-105 font-black'
                              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {st.name}
                        </button>
                      );
                    })}

                  {selectedStudentFilterId !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => handleRefreshStudentData(selectedStudentFilterId)}
                      disabled={refreshingStudent}
                      className="ml-auto px-2.5 py-1 rounded-lg text-xs font-black bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition-all flex items-center gap-1 cursor-pointer shrink-0 shadow-2xs active:scale-95"
                      title="선택된 학생의 최신 응시 상태를 동기화합니다"
                    >
                      <RefreshCw size={12} className={refreshingStudent ? 'animate-spin text-indigo-600' : 'text-indigo-600'} />
                      <span>{refreshingStudent ? '동기화 중...' : '최신화'}</span>
                    </button>
                  )}
                </div>
              )}

              {/* 하단 서브 필터: 필터칩 (다중 선택 지원) & 미분류 & 즐겨찾기 프리셋 툴바 */}
              {(() => {
                // 🌟 [사용자 요청] 학년 및 학생 필터 조건이 반영된 시험지 목록(Scoped Exams)을 기준으로 분류 카운트 산출
                const scopedExams = exams.filter(exam => {
                  if (examListGradeFilter !== 'ALL' && exam.grade !== examListGradeFilter) {
                    return false;
                  }
                  if (selectedStudentFilterId !== 'ALL') {
                    if (!exam.assigned_student_ids || !exam.assigned_student_ids.includes(selectedStudentFilterId)) {
                      return false;
                    }
                  }
                  if (appliedExamSearch.trim()) {
                    if (!exam.title.toLowerCase().includes(appliedExamSearch.trim().toLowerCase())) {
                      return false;
                    }
                  }
                  return true;
                });

                const scopeLabel = (() => {
                  if (selectedStudentFilterId !== 'ALL') {
                    const st = students.find(s => s.id === selectedStudentFilterId);
                    return st ? `${st.name} 학생` : '선택 학생';
                  }
                  if (examListGradeFilter !== 'ALL') {
                    return examListGradeFilter;
                  }
                  return null;
                })();

                const uncategorizedCount = scopedExams.filter(
                  e => !Array.isArray(e.filter_chip_ids) || e.filter_chip_ids.length === 0
                ).length;
                const isAllSelected = selectedFilterChipIds.length === 0 && !isUncategorizedFilter;
                const isAnyFilterActive = !!(
                  appliedExamSearch ||
                  examListGradeFilter !== 'ALL' ||
                  selectedStudentFilterId !== 'ALL' ||
                  examSortOption !== 'latest' ||
                  selectedFilterChipIds.length > 0 ||
                  isUncategorizedFilter
                );

                return (
                  <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
                    {/* 1행: 분류 필터 바 */}
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-slate-400 mr-1 flex items-center gap-1.5">
                          <span>분류</span>
                          {scopeLabel && (
                            <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/80 shadow-2xs">
                              {scopeLabel} 기준
                            </span>
                          )}
                          <span>:</span>
                        </span>

                        {/* 전체 칩 (모든 필터 해제) */}
                        <button
                          type="button"
                          onClick={handleSelectAllFilter}
                          className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer ${
                            isAllSelected
                              ? 'bg-slate-800 text-white shadow-2xs font-black'
                              : 'text-slate-500 hover:bg-slate-100'
                          }`}
                        >
                          전체 ({scopedExams.length})
                        </button>

                        {/* 등록된 커스텀 필터칩들 목록 렌더링 (다중 선택 토글) */}
                        {filterChips.map((chip) => {
                          const isSelected = selectedFilterChipIds.includes(chip.id);
                          let matchCount = 0;
                          if (chip.id === 'chip_default_normal') {
                            matchCount = scopedExams.filter(e => !(e.is_wrong_review || e.title.startsWith('[오답]'))).length;
                          } else if (chip.id === 'chip_default_wrong') {
                            matchCount = scopedExams.filter(e => e.is_wrong_review || e.title.startsWith('[오답]')).length;
                          } else {
                            matchCount = scopedExams.filter(e => Array.isArray(e.filter_chip_ids) && e.filter_chip_ids.includes(chip.id)).length;
                          }

                          return (
                            <FilterChipBadge
                              key={chip.id}
                              chip={chip}
                              size="sm"
                              isActive={isSelected}
                              count={matchCount}
                              className={matchCount === 0 && !isSelected ? 'opacity-40 grayscale-40' : ''}
                              onClick={() => handleToggleFilterChip(chip.id)}
                            />
                          );
                        })}

                        {/* 🏷️ 미분류 필터칩 (태그 없는 시험지만 모아보기) */}
                        <button
                          type="button"
                          onClick={handleToggleUncategorized}
                          className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer border flex items-center gap-1 ${
                            isUncategorizedFilter
                              ? 'bg-slate-700 text-white border-slate-700 shadow-xs font-black'
                              : uncategorizedCount === 0
                              ? 'bg-white text-slate-300 border-slate-200 opacity-40 grayscale-40'
                              : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                          }`}
                          title="분류 필터칩이 지정되지 않은 시험지만 모아보기"
                        >
                          <span>🏷️</span>
                          <span>미분류</span>
                          <span className="text-[10px] opacity-75">({uncategorizedCount})</span>
                        </button>

                        {/* ⚙️ 필터칩 스튜디오 관리 버튼 */}
                        <button
                          type="button"
                          onClick={() => setIsFilterStudioOpen(true)}
                          className="px-2 py-1 rounded-lg font-bold text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-600 transition-all flex items-center gap-1 cursor-pointer border border-slate-200/60 ml-0.5"
                          title="필터칩 추가, 수정, 삭제, 순서 변경"
                        >
                          <span>⚙️</span>
                          <span>필터칩 관리</span>
                        </button>

                        {/* ⭐ 즐겨찾기 관리 버튼 */}
                        <button
                          type="button"
                          onClick={() => {
                            setPresetModalMode('manage');
                            setIsPresetModalOpen(true);
                          }}
                          className={`px-2 py-1 rounded-lg font-bold text-[11px] transition-all flex items-center gap-1 cursor-pointer border ${
                            filterPresets.length > 0
                              ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-500 border-slate-200/60'
                          }`}
                          title="자주 쓰는 필터 조합 즐겨찾기 관리"
                        >
                          <Star size={11} className={filterPresets.length > 0 ? 'fill-amber-400 text-amber-500' : 'text-slate-400'} />
                          <span>즐겨찾기 ({filterPresets.length})</span>
                        </button>
                      </div>

                      {/* 검색 결과 카운트 및 초기화 버튼 */}
                      {isAnyFilterActive && (
                        <div className="flex items-center gap-2">
                          <span className="text-slate-500 font-bold">
                            결과: <strong className="text-violet-600">{filteredExams.length}</strong>개
                          </span>
                          <button
                            onClick={handleResetExamFilters}
                            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw size={11} />
                            <span>필터 초기화</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* 2행: 🌟 다중 선택 제어바 & 즐겨찾기 퀵 툴바 (2개 이상 선택되었거나 즐겨찾기가 있을 때 표시) */}
                    {(selectedFilterChipIds.length >= 2 || filterPresets.length > 0) && (
                      <div className="flex items-center justify-between pt-2 border-t border-slate-100/80 flex-wrap gap-2 text-xs bg-slate-50/60 p-2 rounded-xl border border-slate-200/60">
                        {/* 좌측: 다중 선택 컨트롤 (2개 이상 선택 시) */}
                        {selectedFilterChipIds.length >= 2 ? (
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[11px] font-black text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-2 py-0.5 rounded-md flex items-center gap-1">
                              <Sparkles size={11} className="text-indigo-500" />
                              <span>선택됨 {selectedFilterChipIds.length}개</span>
                            </span>

                            {/* 🎯 AND vs 📚 OR 토글 스위치 */}
                            <div className="flex items-center bg-white p-0.5 rounded-lg border border-slate-200 text-[10px] shadow-2xs">
                              <button
                                type="button"
                                onClick={() => setFilterMatchMode('AND')}
                                className={`px-2 py-0.5 rounded-md font-black transition-all cursor-pointer ${
                                  filterMatchMode === 'AND'
                                    ? 'bg-indigo-600 text-white shadow-2xs'
                                    : 'text-slate-500 hover:text-slate-800'
                                }`}
                                title="선택된 모든 필터가 붙은 시험지만 검색"
                              >
                                🎯 모두 포함 (AND)
                              </button>
                              <button
                                type="button"
                                onClick={() => setFilterMatchMode('OR')}
                                className={`px-2 py-0.5 rounded-md font-black transition-all cursor-pointer ${
                                  filterMatchMode === 'OR'
                                    ? 'bg-indigo-600 text-white shadow-2xs'
                                    : 'text-slate-500 hover:text-slate-800'
                                }`}
                                title="선택된 필터 중 하나라도 붙은 시험지 검색"
                              >
                                📚 하나라도 포함 (OR)
                              </button>
                            </div>

                            {/* ⭐ 즐겨찾기 저장 버튼 */}
                            <button
                              type="button"
                              onClick={() => {
                                setPresetModalMode('save');
                                setIsPresetModalOpen(true);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-[10px] font-black border border-amber-200 transition-all flex items-center gap-1 cursor-pointer shadow-2xs"
                              title="현재 선택된 필터칩 조합을 즐겨찾기로 저장"
                            >
                              <Star size={11} className="fill-amber-400 text-amber-500" />
                              <span>⭐ 이 조합 즐겨찾기 저장</span>
                            </button>

                            <button
                              type="button"
                              onClick={handleSelectAllFilter}
                              className="text-[10px] font-bold text-slate-400 hover:text-slate-700 underline cursor-pointer"
                            >
                              선택 해제
                            </button>
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-400 font-medium">
                            💡 필터칩을 2개 이상 선택하면 AND / OR 조건 및 즐겨찾기 저장이 가능합니다.
                          </div>
                        )}

                        {/* 우측: 등록된 즐겨찾기 원클릭 퀵 버튼들 */}
                        {filterPresets.length > 0 && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] font-black text-amber-700 flex items-center gap-0.5">
                              <Star size={11} className="fill-amber-400 text-amber-500" />
                              <span>빠른 즐겨찾기:</span>
                            </span>
                            {filterPresets.map(preset => {
                              const isActive = activePresetId === preset.id;
                              return (
                                <button
                                  key={preset.id}
                                  type="button"
                                  onClick={() => handleApplyPreset(preset)}
                                  className={`px-2 py-0.5 rounded-lg text-[10px] font-black transition-all flex items-center gap-1 cursor-pointer border ${
                                    isActive
                                      ? 'bg-amber-400 text-amber-950 border-amber-500 shadow-2xs font-black'
                                      : 'bg-white hover:bg-amber-50 text-slate-700 border-amber-200/80'
                                  }`}
                                  title={`클릭하여 '${preset.name}' 즐겨찾기 적용 (${preset.match_mode === 'AND' ? '모두 포함' : '하나라도 포함'})`}
                                >
                                  <span>{preset.name}</span>
                                  <span className="text-[9px] opacity-75">
                                    ({preset.match_mode})
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {/* 🌟 [선택 학생 미니 서머리 카드] 특정 학생 선택 시 상단에 종합 통계 배너 노출 */}
          {selectedStudentStats && (
            <div className="bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500 p-0.5 rounded-3xl shadow-sm animate-in fade-in slide-in-from-top-2 duration-300">
              <div className="bg-white rounded-[22px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-indigo-50 text-indigo-700 flex items-center justify-center font-black text-base shadow-2xs shrink-0">
                    {selectedStudentStats.student.name[0]}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-black text-slate-800">
                        {selectedStudentStats.student.name} <span className="text-xs text-indigo-600 font-bold">({selectedStudentStats.student.grade})</span>
                      </h4>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-purple-50 text-purple-700 border border-purple-200">
                        학생 맞춤 분석
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5 font-medium">
                      이 학생에게 배정된 시험지와 응시 점수를 종합 집계합니다.
                    </p>
                  </div>
                </div>

                {/* 요약 메트릭 뱃지들 */}
                <div className="flex items-center gap-2 flex-wrap text-xs">
                  <div className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 font-bold text-slate-600">
                    총 배정: <strong className="text-slate-900 font-black">{selectedStudentStats.totalAssigned}</strong>개
                  </div>
                  <div className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 font-bold text-emerald-800">
                    응시 완료: <strong className="font-black text-emerald-900">{selectedStudentStats.completedCount}</strong>개
                  </div>
                  {/* 🌟 [신규] 풀이 중 메트릭 뱃지 */}
                  <div className={`px-3 py-1.5 rounded-xl border font-bold flex items-center gap-1.5 ${
                    selectedStudentStats.inProgressCount > 0
                      ? 'bg-indigo-50 border-indigo-200 text-indigo-800 shadow-2xs'
                      : 'bg-slate-50 border-slate-200 text-slate-500'
                  }`}>
                    {selectedStudentStats.inProgressCount > 0 && (
                      <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-600"></span>
                      </span>
                    )}
                    풀이 중: <strong className={`font-black ${selectedStudentStats.inProgressCount > 0 ? 'text-indigo-900' : 'text-slate-700'}`}>{selectedStudentStats.inProgressCount}</strong>개
                  </div>
                  <div className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 font-bold text-amber-800">
                    미응시: <strong className="font-black text-amber-900">{selectedStudentStats.uncompletedCount}</strong>개
                  </div>
                  {selectedStudentStats.avgScore !== null && (
                    <div className="px-3 py-1.5 rounded-xl bg-purple-50 border border-purple-200 font-bold text-purple-800">
                      평균 점수: <strong className="font-black text-purple-900">{selectedStudentStats.avgScore}</strong>점
                    </div>
                  )}
                  {selectedStudentStats.wrongCompletionRate !== null && (
                    <div className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 font-bold text-rose-800">
                      오답 클리닉 완수: <strong className="font-black text-rose-900">{selectedStudentStats.wrongCompletionRate}%</strong>
                    </div>
                  )}

                  {/* 🔄 [신규] 특정 학생 응시현황 최신화 버튼 */}
                  <button
                    type="button"
                    onClick={() => handleRefreshStudentData(selectedStudentStats.student.id)}
                    disabled={refreshingStudent}
                    className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-600 hover:to-purple-700 text-white text-xs font-black flex items-center gap-1.5 transition-all shadow-sm hover:shadow active:scale-95 cursor-pointer ml-auto shrink-0"
                    title={`${selectedStudentStats.student.name} 학생의 최근 제출 답안 및 점수를 즉시 다시 불러옵니다`}
                  >
                    <RefreshCw size={13} className={refreshingStudent ? 'animate-spin' : ''} />
                    <span>
                      {refreshingStudent
                        ? '동기화 중...'
                        : refreshSuccessMessage || `${selectedStudentStats.student.name} 최신화`}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {exams.length === 0 ? (
            <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-16 text-center space-y-4 shadow-xs">
              <div className="w-16 h-16 bg-violet-50 text-violet-600 rounded-2xl flex items-center justify-center mx-auto">
                <FileCheck size={32} />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-black text-slate-700">생성된 시험지가 없습니다</h3>
                <p className="text-xs text-slate-400">
                  우측 상단의 [새 시험지 만들기] 버튼을 눌러 첫 번째 맞춤 시험지를 제작해보세요!
                </p>
              </div>
              <button
                onClick={() => setActiveTab('create')}
                className="mt-4 px-6 py-3 bg-violet-600 hover:bg-violet-700 text-white rounded-xl text-xs font-black transition-all shadow-md shadow-violet-200 cursor-pointer"
              >
                + 새 시험지 만들기
              </button>
            </div>
          ) : filteredExams.length === 0 ? (
            <div className="bg-white rounded-3xl border border-dashed border-slate-200 p-16 text-center space-y-4 shadow-xs">
              <div className="w-16 h-16 bg-slate-50 text-slate-400 rounded-2xl flex items-center justify-center mx-auto">
                <Search size={32} />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-black text-slate-700">검색 조건에 맞는 시험지가 없습니다</h3>
                <p className="text-xs text-slate-400">
                  입력한 검색어 또는 선택한 필터 조건에 일치하는 시험지가 없습니다.
                </p>
              </div>
              <button
                onClick={handleResetExamFilters}
                className="mt-2 px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw size={13} />
                <span>필터 초기화</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {/* 🌟 다중 선택 일괄 작업 헤더 바 */}
              <div className="flex items-center justify-between pb-1 px-1">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleSelectAllFilteredExams}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all flex items-center gap-2 cursor-pointer shadow-2xs"
                  >
                    <div className={`w-4 h-4 rounded-md border flex items-center justify-center transition-colors ${
                      filteredExams.length > 0 && filteredExams.every(e => selectedExamIds.has(e.id))
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'border-slate-300 bg-white'
                    }`}>
                      {filteredExams.length > 0 && filteredExams.every(e => selectedExamIds.has(e.id)) && (
                        <Check size={11} className="stroke-[3]" />
                      )}
                    </div>
                    <span>
                      {filteredExams.length > 0 && filteredExams.every(e => selectedExamIds.has(e.id))
                        ? '전체 선택 해제'
                        : '현재 결과 전체 선택'}
                    </span>
                  </button>

                  {selectedExamIds.size > 0 && (
                    <span className="text-xs font-black text-indigo-600 bg-indigo-50 border border-indigo-200/80 px-2.5 py-1 rounded-lg">
                      {selectedExamIds.size}개 시험지 선택됨
                    </span>
                  )}
                </div>

                {selectedExamIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedExamIds(new Set())}
                    className="text-xs text-slate-400 hover:text-slate-600 font-bold underline cursor-pointer"
                  >
                    선택 모두 취소
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredExams.map(exam => {
                  const assignedCount = exam.assigned_student_ids ? exam.assigned_student_ids.length : 0;
                  const isWrong = !!exam.is_wrong_review || exam.title.startsWith('[오답]');
                  const relatedSubs = allSubmissions.filter(s => s.exam_id === exam.id);
                  const isSingleStudentMode = selectedStudentFilterId !== 'ALL';
                  const studentSub = isSingleStudentMode 
                    ? relatedSubs.find(s => s.student_id === selectedStudentFilterId)
                    : null;
                  const studentTempProg = isSingleStudentMode 
                    ? studentTempProgressMap[exam.id] 
                    : null;
                  const isSelected = selectedExamIds.has(exam.id);

                  return (
                    <div
                      key={exam.id}
                      className={`bg-white rounded-3xl border p-6 shadow-xs hover:shadow-xl transition-all flex flex-col justify-between group relative overflow-hidden ${
                        isSelected
                          ? 'border-indigo-500 ring-2 ring-indigo-500/20 bg-indigo-50/10'
                          : isWrong
                          ? 'border-rose-200 hover:border-rose-400'
                          : 'border-slate-200 hover:border-violet-400'
                      }`}
                    >
                      <div className="space-y-4">
                        {/* 카드 상단 배지 */}
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {/* 🌟 다중 선택 체크박스 */}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleSelectExam(exam.id);
                              }}
                              className={`w-5 h-5 rounded-md border flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                                isSelected
                                  ? 'bg-indigo-600 border-indigo-600 text-white shadow-xs'
                                  : 'border-slate-300 bg-white hover:border-indigo-400 text-transparent'
                              }`}
                              title={isSelected ? '선택 해제' : '시험지 선택'}
                            >
                              <Check size={12} className={isSelected ? 'stroke-[3]' : ''} />
                            </button>

                            <span className={`px-2.5 py-1 border text-[11px] font-black rounded-lg ${
                              isWrong
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-violet-50 text-violet-700 border border-violet-200'
                            }`}>
                              {exam.grade}
                            </span>
                          {isWrong && (
                            <span className="px-2 py-0.5 bg-rose-500 text-white text-[10px] font-black rounded-md flex items-center gap-1">
                              <RotateCcw size={10} />
                              오답
                            </span>
                          )}

                          {/* 🔒 이탈 잠금 모드 원클릭 토글 */}
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleToggleExamLockdown(exam); }}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black border flex items-center gap-1 transition-all cursor-pointer ${
                              exam.enable_lockdown
                                ? 'bg-violet-600 text-white border-violet-700 shadow-2xs'
                                : 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200'
                            }`}
                            title={exam.enable_lockdown ? '화면 이탈 잠금 ON (클릭 시 자율 응시로 전환)' : '화면 이탈 잠금 OFF (클릭 시 잠금 모드로 전환)'}
                          >
                            {exam.enable_lockdown ? <Lock size={10} /> : <Unlock size={10} />}
                            <span>{exam.enable_lockdown ? '잠금 ON' : '잠금 OFF'}</span>
                          </button>

                          {/* 📷 풀이 인증샷 원클릭 토글 */}
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleToggleExamProof(exam); }}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black border flex items-center gap-1 transition-all cursor-pointer ${
                              exam.require_proof_image
                                ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-2xs font-extrabold'
                                : 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200'
                            }`}
                            title={exam.require_proof_image ? '풀이 인증샷 필수 ON (클릭 시 OFF 전환)' : '풀이 인증샷 OFF (클릭 시 필수 인증으로 전환)'}
                          >
                            <Camera size={10} />
                            <span>{exam.require_proof_image ? '인증 ON' : '인증 OFF'}</span>
                          </button>

                          {/* 🔔 [신규] 학생 접속 시 미완료 리마인드 팝업 알림 토글 */}
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleToggleRemindPopup(exam); }}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black border flex items-center gap-1 transition-all cursor-pointer ${
                              exam.remind_popup
                                ? 'bg-indigo-600 text-white border-indigo-700 shadow-2xs font-bold'
                                : 'bg-slate-100 text-slate-400 border-slate-200 hover:bg-slate-200'
                            }`}
                            title={exam.remind_popup ? '학생 접속 시 미완료 알림 팝업 ON (클릭 시 OFF)' : '학생 접속 시 미완료 알림 팝업 OFF (클릭 시 ON)'}
                          >
                            <Bell size={10} className={exam.remind_popup ? 'fill-white' : ''} />
                            <span>{exam.remind_popup ? '알림 ON' : '알림 OFF'}</span>
                          </button>

                          {/* 🏷️ 시험지에 부여된 커스텀 필터칩 뱃지들 */}
                          {Array.isArray(exam.filter_chip_ids) && exam.filter_chip_ids.map(chipId => {
                            const foundChip = filterChips.find(c => c.id === chipId);
                            if (!foundChip) return null;
                            return (
                              <FilterChipBadge
                                key={foundChip.id}
                                chip={foundChip}
                                size="xs"
                                isActive={selectedFilterChipIds.includes(foundChip.id)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleFilterChip(foundChip.id);
                                }}
                                className="cursor-pointer"
                              />
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenDurationModal(exam);
                          }}
                          className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold shrink-0 border border-slate-200 bg-slate-50 hover:bg-violet-50 hover:border-violet-300 text-slate-600 hover:text-violet-700 transition-all cursor-pointer shadow-2xs group/duration"
                          title="시험지 제목·시간·분류 수정 (클릭)"
                        >
                          <Clock size={13} className="text-slate-400 group-hover/duration:text-violet-600 transition-colors" />
                          <span className="font-black">{exam.duration_min > 0 ? `${exam.duration_min}분` : '무제한'}</span>
                          <Edit2 size={11} className="text-slate-300 group-hover/duration:text-violet-500 transition-colors ml-0.5" />
                        </button>
                      </div>

                      {/* 시험지 타이틀 및 소형 아이브로우 뱃지 */}
                      {(() => {
                        const parsed = parseExamRoundAndBaseTitle(exam.title);
                        const isTreasure = Boolean(exam.is_treasure_hunt || parsed.isTreasure);
                        const roundNum = exam.wrong_round || parsed.currentRound;
                        const cleanDisplayTitle = parseExamRoundAndBaseTitle(exam.base_exam_title || exam.title).cleanBaseTitle;
                        const studentDisplay = exam.target_student_name || parsed.studentName;
                        const isTwinVariant =
                          exam.is_twin_variant !== undefined
                            ? Boolean(exam.is_twin_variant)
                            : (Array.isArray(exam.questions) && exam.questions.some((q: any) => q.is_twin)) ||
                              (/^\[[^\]]*쌍둥이/i.test(exam.title) && parsed.isTwin);
                        const cardInstSummary = getInstallmentSubmissionSummary(
                          exam,
                          isSingleStudentMode ? studentSub : undefined
                        );

                        return (
                          <div>
                            {/* 소형 회차 아이브로우 뱃지 */}
                            {(isWrong || isTreasure || roundNum > 0 || cardInstSummary) && (
                              <div className="flex items-center gap-1.5 mb-1.5 flex-wrap">
                                {cardInstSummary ? (
                                  <>
                                    <span className="px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-700 border border-violet-300/60 text-[10px] font-black flex items-center gap-1 shadow-2xs">
                                      <span>
                                        🧩 할부·누적 {cardInstSummary.totalSets}세트 (
                                        {isSingleStudentMode && studentSub
                                          ? `${cardInstSummary.progress.completedCourseRounds}/${cardInstSummary.progress.totalCourseRounds}바퀴`
                                          : `총 ${cardInstSummary.progress.totalCourseRounds}바퀴`}
                                        )
                                      </span>
                                      <span className="opacity-80 font-bold">• {isTwinVariant ? '변형' : '원본'}</span>
                                    </span>
                                    {isSingleStudentMode && studentSub && cardInstSummary.latestCoords && (
                                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black shadow-2xs">
                                        최근: 세트{cardInstSummary.latestCoords.setIndex + 1}·{cardInstSummary.latestCoords.setRound}바퀴
                                      </span>
                                    )}
                                  </>
                                ) : isTreasure ? (
                                  <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 border border-amber-400/40 text-[10px] font-black flex items-center gap-1 shadow-2xs">
                                    <Sparkles size={11} className="fill-amber-500 text-amber-500" />
                                    <span>💎 보물회수 {roundNum > 0 ? `${roundNum}회차` : ''}</span>
                                    <span className="opacity-80 font-bold">• {isTwinVariant ? '변형' : '원본'}</span>
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-black flex items-center gap-1 shadow-2xs">
                                    <RotateCcw size={10} />
                                    <span>오답 {roundNum > 0 ? `${roundNum}회차` : '클리닉'}</span>
                                    <span className="opacity-80 font-bold">• {isTwinVariant ? '변형' : '원본'}</span>
                                  </span>
                                )}

                                {studentDisplay && (
                                  <span className="text-[10px] font-black text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-300 inline-flex items-center gap-1 shadow-2xs">
                                    <Lock size={10} className="text-amber-600" />
                                    <span>{studentDisplay} 전용</span>
                                  </span>
                                )}
                              </div>
                            )}

                            <h3 className={`text-xl font-black transition-colors line-clamp-1 ${
                              isWrong
                                ? 'text-slate-800 group-hover:text-rose-600'
                                : 'text-slate-800 group-hover:text-violet-700'
                            }`} title={studentDisplay ? `[${studentDisplay} 전용] ${cleanDisplayTitle}` : cleanDisplayTitle}>
                              {studentDisplay && (
                                <span className="text-amber-600 mr-1.5 font-black text-base">[{studentDisplay} 전용]</span>
                              )}
                              {cleanDisplayTitle}
                            </h3>
                            <p className="text-xs text-slate-400 font-medium mt-1">
                              {cardInstSummary ? (
                                <>
                                  전체 보물 풀 {exam.questions.length}문항 • {cardInstSummary.installment.chunk_size}문항 분할 (
                                  {cardInstSummary.installment.unlock_mode === 'free' ? '자유 선택' : '순차 해금'})
                                </>
                              ) : (
                                <>총 {exam.questions.length}문항 • 생성일: {new Date(exam.created_at).toLocaleDateString()}</>
                              )}
                            </p>

                            {cardInstSummary && isSingleStudentMode && studentSub && (
                              <div className="mt-2 flex items-center gap-2">
                                <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200/70">
                                  <div
                                    className="h-full bg-gradient-to-r from-violet-500 to-emerald-500 rounded-full transition-all"
                                    style={{ width: `${Math.min(100, cardInstSummary.percent)}%` }}
                                  />
                                </div>
                                <span className="text-[10px] font-black text-violet-700 shrink-0">
                                  {cardInstSummary.progress.completedCourseRounds}/{cardInstSummary.progress.totalCourseRounds}바퀴 ({cardInstSummary.percent}%)
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* 🌟 특정 학생 필터가 걸려있을 때: 해당 학생의 점수 / 미응시 뱃지 직관적 노출 */}
                      {isSingleStudentMode ? (() => {
                        const studentResetArchive = resetArchiveSummaries.find(
                          (a) => a.exam_id === exam.id && a.student_id === selectedStudentFilterId
                        );
                        const resetHistList = Array.isArray(studentResetArchive?.round_history)
                          ? studentResetArchive.round_history
                          : [];
                        const resetHistCount = resetHistList.length;
                        const latestResetHist = resetHistCount > 0 ? resetHistList[resetHistCount - 1] : null;

                        if (studentSub) {
                          return (
                            <div className="bg-emerald-50 border border-emerald-200/80 rounded-2xl p-3 flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                {(() => {
                                  const subInstSummary = getInstallmentSubmissionSummary(exam, studentSub);
                                  return (
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-base">🎯</span>
                                      {subInstSummary?.latestCoords && (
                                        <span className="text-[10px] font-black text-emerald-800 bg-white/90 px-1.5 py-0.5 rounded border border-emerald-200">
                                          세트{subInstSummary.latestCoords.setIndex + 1}·{subInstSummary.latestCoords.setRound}바퀴
                                        </span>
                                      )}
                                      <span className="font-black text-emerald-950 text-sm">{studentSub.score}점</span>
                                      <span className="text-[11px] font-bold text-emerald-700">
                                        ({studentSub.correct_count} / {studentSub.total_questions}문항 정답)
                                      </span>
                                      {resetHistCount > 0 && (
                                        <span
                                          className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded"
                                          title="초기화 후 재응시한 시험지입니다 (상세보기에서 과거 이력 확인 가능)"
                                        >
                                          이전 이력 {resetHistCount}회
                                        </span>
                                      )}
                                    </div>
                                  );
                                })()}
                                {studentSub.submitted_at && (
                                  <span className="text-[10px] text-slate-400 font-medium block mt-0.5">
                                    응시: {new Date(studentSub.submitted_at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const st = students.find(s => s.id === selectedStudentFilterId);
                                    handleOpenStudentDetail(st, studentSub, exam);
                                  }}
                                  className="px-2.5 py-1 bg-white border border-emerald-300 rounded-xl text-emerald-800 font-black text-[11px] hover:bg-emerald-100 shadow-2xs transition-all cursor-pointer"
                                >
                                  상세 보기
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const st = students.find(s => s.id === selectedStudentFilterId);
                                    handleCreateWrongExam(st, studentSub, exam);
                                  }}
                                  disabled={creatingWrongExamModal}
                                  className="px-2.5 py-1 bg-gradient-to-r from-amber-500 via-rose-500 to-rose-600 hover:from-amber-600 hover:to-rose-700 text-white rounded-xl font-black text-[11px] shadow-xs hover:shadow transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="이 시험지의 틀린 문제를 모아 즉시 보물회수(오답) 시험지를 생성합니다"
                                >
                                  <RotateCcw size={11} className={creatingWrongExamModal ? 'animate-spin' : ''} />
                                  <span>💎 보물회수</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const st = students.find(s => s.id === selectedStudentFilterId);
                                    if (st) {
                                      setResetModalTargets([{ exam, student: st, submission: studentSub }]);
                                    }
                                  }}
                                  className="px-2 py-1 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-xl font-black text-[11px] shadow-2xs transition-all flex items-center gap-1 cursor-pointer"
                                  title="이 시험지의 제출 기록을 초기화하여 학생이 다시 풀 수 있게 합니다 (기존 기록은 히스토리 보존)"
                                >
                                  <RotateCcw size={11} />
                                  <span>초기화</span>
                                </button>
                              </div>
                            </div>
                          );
                        }

                        if (studentTempProg && (studentTempProg.answered_count || 0) > 0) {
                          return (
                            /* 🌟 [신규] 풀이 중 상태 노출! */
                            <div className="bg-indigo-50/90 border border-indigo-200 rounded-2xl p-3 flex items-center justify-between text-xs shadow-2xs">
                              <div className="flex items-center gap-2.5">
                                <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                                  <Edit3 size={15} className="animate-pulse" />
                                </div>
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-black text-indigo-950 text-xs">
                                      풀이 중 ({studentTempProg.answered_count} / {exam.questions.length}문항)
                                    </span>
                                    <span className="relative flex h-2 w-2">
                                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                                      <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-600"></span>
                                    </span>
                                  </div>
                                  <span className="text-[10px] text-indigo-600 font-medium block mt-0.5">
                                    진행률: {Math.round(((studentTempProg.answered_count || 0) / (exam.questions.length || 1)) * 100)}%
                                    {studentTempProg.updated_at && ` • 최근: ${new Date(studentTempProg.updated_at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}`}
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {resetHistCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const st = students.find(s => s.id === selectedStudentFilterId);
                                      handleOpenStudentDetail(st, null, exam);
                                    }}
                                    className="px-2 py-1.5 bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl font-black text-[10px] transition-all flex items-center gap-1 cursor-pointer"
                                    title="초기화 전 응시 이력 상세 보기"
                                  >
                                    <History size={11} />
                                    <span>이력 {resetHistCount}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    const st = students.find(s => s.id === selectedStudentFilterId);
                                    if (st) {
                                      setLiveMonitoringStudent({ student: st, progress: studentTempProg });
                                      setResultsModalExam(exam);
                                    }
                                  }}
                                  className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-black text-[11px] shadow-xs hover:shadow transition-all flex items-center gap-1 cursor-pointer"
                                  title="현재 실시간 풀이 답안 및 가채점 확인"
                                >
                                  <Eye size={12} />
                                  <span>실시간 확인</span>
                                </button>
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div className="bg-amber-50/80 border border-amber-200/80 rounded-2xl p-3 flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-base shrink-0">⏳</span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-black text-amber-900 leading-tight">미응시 (대기 중)</span>
                                  {resetHistCount > 0 && latestResetHist && (
                                    <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-black">
                                      재응시 대기 · 직전 {latestResetHist.score}점 ({resetHistCount}회 이력)
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] text-amber-700 block truncate mt-0.5">
                                  {resetHistCount > 0 && latestResetHist?.submitted_at
                                    ? `직전 응시: ${new Date(latestResetHist.submitted_at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                                    : '아직 시험을 시작하지 않았습니다'}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {resetHistCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const st = students.find(s => s.id === selectedStudentFilterId);
                                    handleOpenStudentDetail(st, null, exam);
                                  }}
                                  className="px-2.5 py-1 bg-white hover:bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-xl font-black text-[11px] shadow-2xs transition-all flex items-center gap-1 cursor-pointer"
                                  title="초기화 전 제출일, 점수 및 틀린 문항 번호까지 상세 확인"
                                >
                                  <History size={11} />
                                  <span>이력 상세보기</span>
                                </button>
                              )}
                              {exam.remind_popup && (
                                <span className="px-2 py-0.5 bg-amber-200 text-amber-900 font-black rounded-lg text-[10px]">
                                  팝업 예약됨
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })() : (
                        /* 전체 학생 모드일 때: 배정 현황 박스 */
                        <div className="bg-slate-50 rounded-2xl p-3 flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Users size={16} className="text-slate-400" />
                            <span className="text-xs font-bold text-slate-600">배정된 학생</span>
                          </div>
                          <div className="text-right">
                            <span className={`text-sm font-black ${isWrong ? 'text-rose-600' : 'text-violet-700'}`}>
                              {assignedCount}명
                            </span>
                            <span className="text-[10px] text-slate-400 font-bold block">
                              제출: {relatedSubs.length}명
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 카드 하단 액션 버튼바 */}
                    <div className="pt-6 border-t border-slate-100 flex items-center justify-between gap-2 mt-4">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleOpenAssignModal(exam)}
                          className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5"
                          title="학생 배정 관리"
                        >
                          <Users size={14} />
                          배정 관리
                        </button>
                        <button
                          onClick={() => handleOpenResultsModal(exam)}
                          className="px-3 py-2 bg-violet-50 hover:bg-violet-100 text-violet-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5"
                          title="학생별 응시 결과 확인"
                        >
                          <Eye size={14} />
                          응시 현황
                        </button>
                        <button
                          type="button"
                          onClick={() => setChoicesEditExam(exam)}
                          className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 border border-indigo-200/70"
                          title="문항 정답 및 객관식 보기 관리/주입 검수"
                        >
                          <Sparkles size={14} />
                          보기 관리
                        </button>
                        <button
                          onClick={() => setPrintModalExam(exam)}
                          className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer border border-emerald-200/60"
                          title="시험지 인쇄 및 출력 설정"
                        >
                          <Printer size={14} />
                          출력
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadExamPdf(exam)}
                          disabled={!!pdfProgress}
                          className="px-3 py-2 bg-blue-50 hover:bg-blue-100 disabled:bg-blue-50/50 text-blue-700 disabled:text-blue-400 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer border border-blue-200/80 shadow-2xs group"
                          title="이 시험지를 내 컴퓨터에 PDF 파일로 직접 다운로드 (프린터 미사용)"
                        >
                          <Download size={14} className="group-hover:-translate-y-0.5 transition-transform" />
                          <span>PDF 저장</span>
                        </button>
                      </div>

                      <button
                        onClick={() => handleDeleteExam(exam.id, exam.title)}
                        className="p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-xl transition-all"
                        title="시험지 삭제"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 🌟 하단 플로팅 다중 선택 액션바 */}
            {selectedExamIds.size > 0 && (
              <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-40 bg-slate-900/95 text-white backdrop-blur-md px-5 py-3 rounded-2xl shadow-2xl border border-slate-700/80 flex items-center gap-4 animate-in slide-in-from-bottom-5">
                <div className="flex items-center gap-2 pr-3 border-r border-slate-700/80">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
                  <span className="text-xs font-black">{selectedExamIds.size}개 선택됨</span>
                  <button
                    type="button"
                    onClick={() => setSelectedExamIds(new Set())}
                    className="text-[11px] text-slate-400 hover:text-white underline ml-1 cursor-pointer"
                  >
                    해제
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {/* 1. 일괄 학생 배정 */}
                  <button
                    type="button"
                    onClick={() => setIsBatchAssignModalOpen(true)}
                    disabled={isBatchOperating}
                    className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shadow-md shadow-indigo-900/40 cursor-pointer disabled:opacity-50"
                    title="선택한 시험지들에 동일한 학생 그룹을 일괄 배정합니다"
                  >
                    <Users size={14} />
                    <span>일괄 학생 배정</span>
                  </button>

                  {/* 2. 필터칩 일괄 관리 */}
                  <button
                    type="button"
                    onClick={() => setIsBatchChipModalOpen(true)}
                    disabled={isBatchOperating}
                    className="px-3.5 py-2 bg-violet-600 hover:bg-violet-500 text-white rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shadow-md shadow-violet-900/40 cursor-pointer disabled:opacity-50"
                    title="선택한 시험지들에 필터칩을 일괄 부착하거나 제거합니다"
                  >
                    <SlidersHorizontal size={14} />
                    <span>필터칩 일괄 관리</span>
                  </button>

                  {/* 2-1. 학생 필터 모드일 때: 선택한 시험지 일괄 초기화 */}
                  {selectedStudentFilterId !== 'ALL' && (() => {
                    const targetSt = students.find((s) => s.id === selectedStudentFilterId);
                    if (!targetSt) return null;
                    const resettableTargets: ExamResetTarget[] = [];
                    selectedExamIds.forEach((eid) => {
                      const ex = exams.find((e) => e.id === eid);
                      const sub = allSubmissions.find(
                        (s) => s.exam_id === eid && s.student_id === selectedStudentFilterId
                      );
                      if (ex && sub) {
                        resettableTargets.push({ exam: ex, student: targetSt, submission: sub });
                      }
                    });
                    if (resettableTargets.length === 0) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => setResetModalTargets(resettableTargets)}
                        disabled={isBatchOperating}
                        className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shadow-md shadow-amber-900/30 cursor-pointer disabled:opacity-50"
                        title="선택한 시험지 중 이미 응시한 시험지들을 한꺼번에 초기화하여 다시 풀게 합니다"
                      >
                        <RotateCcw size={14} />
                        <span>일괄 초기화 ({resettableTargets.length})</span>
                      </button>
                    );
                  })()}

                  {/* 3. 일괄 삭제 */}
                  <button
                    type="button"
                    onClick={handleBatchDeleteExams}
                    disabled={isBatchOperating}
                    className="px-3.5 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shadow-md shadow-rose-900/40 cursor-pointer disabled:opacity-50"
                    title="선택한 시험지들을 일괄 삭제합니다"
                  >
                    <Trash2 size={14} />
                    <span>일괄 삭제</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    )}

      {/* 🌟 탭 2: 시험지 묶음 [카트리지] */}
      {activeTab === 'bundle' && (
        <ExamBundleTab exams={exams} students={students} />
      )}

      {/* 🌟 탭 3: 실시간 모니터링 센터 */}
      {activeTab === 'proctor' && (
        <RealtimeProctorTab allStudents={students} />
      )}

      {/* 3. 탭 4: 새 시험지 만들기 */}
      {activeTab === 'create' && (
        <div className="space-y-8 animate-in fade-in duration-300">
          
          {/* STEP 1: 기본 정보 설정 */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-5">
            <div className="flex items-center gap-2 font-black text-slate-800 text-base">
              <span className="w-6 h-6 rounded-full bg-violet-600 text-white flex items-center justify-center text-xs">1</span>
              <span>시험지 기본 정보 설정</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1.5">
                  시험지 제목 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={examTitle}
                  onChange={e => setExamTitle(e.target.value)}
                  placeholder="예: 3월 모의평가 대비 핵심 빈출 20제"
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-violet-500 text-sm font-bold"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1.5">
                  대상 학년
                </label>
                <select
                  value={examGrade}
                  onChange={e => {
                    setExamGrade(e.target.value);
                    if (e.target.value !== '공통') {
                      setBankGradeFilter(e.target.value);
                    }
                  }}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-violet-500 text-sm font-bold bg-white"
                >
                  <option value="공통">공통</option>
                  <option value="중1">중1</option>
                  <option value="중2">중2</option>
                  <option value="중3">중3</option>
                  <option value="고1">고1</option>
                  <option value="고2">고2</option>
                  <option value="고3">고3</option>
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-slate-500">
                    제한 시간 (분)
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={isNoTimeLimit}
                      onChange={e => setIsNoTimeLimit(e.target.checked)}
                      className="w-3.5 h-3.5 text-violet-600 rounded border-slate-300 focus:ring-violet-500 cursor-pointer"
                    />
                    <span className={`text-xs font-black transition-colors ${isNoTimeLimit ? 'text-violet-700' : 'text-slate-400'}`}>
                      제한시간 없음 (무제한)
                    </span>
                  </label>
                </div>

                {isNoTimeLimit ? (
                  <div className="w-full px-4 py-2.5 rounded-xl border border-violet-200 bg-violet-50/70 text-violet-700 text-sm font-black flex items-center justify-between">
                    <span>✨ 무제한 (자율 학습 / 대량 문제 모음)</span>
                    <span className="text-[11px] font-bold text-violet-500">시간 제약 없음</span>
                  </div>
                ) : (
                  <input
                    type="number"
                    min={1}
                    placeholder="예: 50, 300 등 자유롭게 입력"
                    value={examDuration === 0 ? '' : examDuration}
                    onChange={e => {
                      const v = e.target.value;
                      setExamDuration(v === '' ? 0 : Math.max(1, parseInt(v, 10) || 0));
                    }}
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-violet-500 text-sm font-bold placeholder:font-normal placeholder:text-slate-400"
                  />
                )}
              </div>
            </div>

            {/* 🌟 [신규] 시험 보안 및 진행 옵션 (이탈 잠금, 풀이 인증샷, 기본값 유지) */}
            <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4 bg-slate-50/80 p-4 rounded-2xl border border-slate-200">
              <div className="flex flex-wrap items-center gap-6">
                {/* 이탈 방지 잠금 토글 */}
                <label className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={examEnableLockdown}
                    onChange={e => handleUpdateLockdownPref(e.target.checked)}
                    className="w-4 h-4 text-violet-600 rounded border-slate-300 focus:ring-violet-500 cursor-pointer"
                  />
                  <div className="flex items-center gap-1.5">
                    {examEnableLockdown ? <Lock size={15} className="text-violet-600" /> : <Unlock size={15} className="text-slate-400" />}
                    <span className={`text-xs font-black ${examEnableLockdown ? 'text-violet-700' : 'text-slate-600'}`}>
                      화면 이탈 방지(잠금)
                    </span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
                      examEnableLockdown ? 'bg-violet-100 text-violet-700' : 'bg-slate-200 text-slate-500'
                    }`}>
                      {examEnableLockdown ? 'ON (학원 정규)' : 'OFF (자율 응시)'}
                    </span>
                  </div>
                </label>

                {/* 풀이 인증샷 필수 토글 */}
                <label className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={examRequireProof}
                    onChange={e => handleUpdateProofPref(e.target.checked)}
                    className="w-4 h-4 text-amber-600 rounded border-slate-300 focus:ring-amber-500 cursor-pointer"
                  />
                  <div className="flex items-center gap-1.5">
                    <Camera size={15} className={examRequireProof ? 'text-amber-600' : 'text-slate-400'} />
                    <span className={`text-xs font-black ${examRequireProof ? 'text-amber-800' : 'text-slate-600'}`}>
                      풀이과정 사진 인증
                    </span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
                      examRequireProof ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-500'
                    }`}>
                      {examRequireProof ? 'ON (필수 제출)' : 'OFF (자율)'}
                    </span>
                  </div>
                </label>
                {/* 💎 [신규] 보물회수 전용 시험지 토글 */}
                <label className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isTreasureExam}
                    onChange={e => setIsTreasureExam(e.target.checked)}
                    className="w-4 h-4 text-amber-500 rounded border-slate-300 focus:ring-amber-500 cursor-pointer"
                  />
                  <div className="flex items-center gap-1.5">
                    <Sparkles size={15} className={isTreasureExam ? 'text-amber-500 fill-amber-500' : 'text-slate-400'} />
                    <span className={`text-xs font-black ${isTreasureExam ? 'text-amber-900' : 'text-slate-600'}`}>
                      💎 보물회수 전용 시험지
                    </span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
                      isTreasureExam ? 'bg-gradient-to-r from-amber-200 to-yellow-200 text-amber-900 border border-amber-300' : 'bg-slate-200 text-slate-500'
                    }`}>
                      {isTreasureExam ? '보물회수 모드 ON' : '일반 시험지'}
                    </span>
                  </div>
                </label>
              </div>

              {/* 기본값(디폴트) 유지 체크박스 */}
              <label className="flex items-center gap-1.5 cursor-pointer select-none text-[11px] text-slate-500 hover:text-slate-800 font-bold bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-2xs">
                <input
                  type="checkbox"
                  checked={rememberPreference}
                  onChange={e => {
                    setRememberPreference(e.target.checked);
                    if (typeof window !== 'undefined') {
                      localStorage.setItem('eduest_pref_remember', String(e.target.checked));
                    }
                  }}
                  className="w-3.5 h-3.5 text-violet-600 rounded border-slate-300 focus:ring-violet-500 cursor-pointer"
                />
                <span>📌 이 설정을 다음 시험지 생성 기본값으로 계속 유지</span>
              </label>
            </div>

            {/* 🌟 분류 필터칩 사전 지정 (선택사항) */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                  <span>🏷️ 분류 필터칩 사전 지정 (선택사항)</span>
                  <span className="text-[10px] text-slate-400 font-normal">생성 즉시 해당 필터로 자동 분류됩니다</span>
                </label>
                <button
                  type="button"
                  onClick={() => setIsFilterStudioOpen(true)}
                  className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <span>⚙️ 새 필터칩 만들기/관리</span>
                </button>
              </div>

              {filterChips.length === 0 ? (
                <div className="p-3 bg-slate-50 rounded-xl text-center text-xs text-slate-400 border border-dashed">
                  등록된 필터칩이 없습니다. 우측 [새 필터칩 만들기]를 눌러 필터칩을 등록해보세요!
                </div>
              ) : (
                <div className="flex items-center gap-1.5 flex-wrap p-2.5 bg-slate-50/70 rounded-2xl border border-slate-200/80">
                  {filterChips.map(chip => {
                    const isSelected = newExamFilterChipIds.includes(chip.id);
                    return (
                      <FilterChipBadge
                        key={chip.id}
                        chip={chip}
                        size="sm"
                        isActive={isSelected}
                        onClick={() => {
                          setNewExamFilterChipIds(prev =>
                            prev.includes(chip.id) ? prev.filter(id => id !== chip.id) : [...prev, chip.id]
                          );
                        }}
                        className="cursor-pointer"
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* STEP 2: 시험 DB 카테고리에서 문항 선택 (2패널) */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-black text-slate-800 text-base">
                <span className="w-6 h-6 rounded-full bg-violet-600 text-white flex items-center justify-center text-xs">2</span>
                <span>시험 DB에서 문항 선택</span>
                <span className="text-xs font-normal text-slate-400">
                  ([테스트자료 관리]에서 선별 등록된 카테고리별 시험 문제입니다)
                </span>
              </div>

              <div className="flex items-center gap-3">
                {/* 학년 필터 */}
                <div className="flex items-center bg-slate-100 p-1 rounded-xl text-xs font-bold">
                  {GRADES.map(g => (
                    <button
                      key={g}
                      onClick={() => setBankGradeFilter(g)}
                      className={`px-3 py-1 rounded-lg transition-all ${
                        bankGradeFilter === g ? 'bg-white text-violet-700 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {g === 'ALL' ? '전체' : g}
                    </button>
                  ))}
                </div>

                <div className="text-xs font-black text-violet-700 bg-violet-50 border border-violet-200 px-3 py-1.5 rounded-xl shrink-0">
                  선택된 문제: {selectedFiles.length}개
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 min-h-[450px]">
              
              {/* 좌측: 시험 DB 카테고리별 문항 목록 */}
              <div className="border border-slate-200 rounded-2xl p-4 flex flex-col bg-slate-50/50">
                <div className="flex items-center justify-between mb-2.5 pb-2.5 border-b border-slate-200">
                  <span className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                    <Layers size={16} className="text-indigo-600" />
                    {bankGradeFilter === 'ALL' ? '전체' : bankGradeFilter} 시험 DB 카테고리 ({bankCategories.length}개)
                  </span>
                  <span className="text-[11px] text-slate-400">
                    전체 {bankItems.length}개 시험문제
                  </span>
                </div>

                {/* 🌟 문항 번호 스마트 필터 바 */}
                <div className="bg-white border border-indigo-100 rounded-xl p-2.5 mb-3 shadow-2xs space-y-2">
                  <div className="flex items-center justify-between gap-1 flex-wrap">
                    <div className="flex items-center gap-1.5 text-xs font-black text-indigo-950">
                      <Filter size={13} className="text-indigo-600" />
                      <span>번호 스마트 필터</span>
                    </div>

                    {/* 프리셋 버튼들 */}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setQNumPreset('all');
                          setQNumStart('');
                          setQNumEnd('');
                          setIsFilterActive(false);
                        }}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all cursor-pointer ${
                          !isFilterActive && qNumPreset === 'all'
                            ? 'bg-slate-800 text-white shadow-2xs'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        전체
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setQNumPreset('1-5');
                          setQNumStart('1');
                          setQNumEnd('5');
                          setIsFilterActive(true);
                        }}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all cursor-pointer ${
                          isFilterActive && qNumPreset === '1-5'
                            ? 'bg-indigo-600 text-white shadow-2xs'
                            : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                        }`}
                      >
                        1~5번
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setQNumPreset('6-10');
                          setQNumStart('6');
                          setQNumEnd('10');
                          setIsFilterActive(true);
                        }}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all cursor-pointer ${
                          isFilterActive && qNumPreset === '6-10'
                            ? 'bg-indigo-600 text-white shadow-2xs'
                            : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                        }`}
                      >
                        6~10번
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setQNumPreset('odd');
                          setQNumStart('');
                          setQNumEnd('');
                          setIsFilterActive(true);
                        }}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all cursor-pointer ${
                          isFilterActive && qNumPreset === 'odd'
                            ? 'bg-rose-600 text-white shadow-2xs'
                            : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                        }`}
                      >
                        🔴 홀수번
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setQNumPreset('even');
                          setQNumStart('');
                          setQNumEnd('');
                          setIsFilterActive(true);
                        }}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all cursor-pointer ${
                          isFilterActive && qNumPreset === 'even'
                            ? 'bg-blue-600 text-white shadow-2xs'
                            : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                        }`}
                      >
                        🔵 짝수번
                      </button>
                    </div>
                  </div>

                  {/* 하단: 구간 직접 입력 + 조건 매칭 쏙 담기 */}
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 flex-wrap">
                    <div className="flex items-center gap-1.5 text-xs text-slate-600">
                      <span className="text-[11px] font-bold text-slate-500">구간:</span>
                      <input
                        type="number"
                        placeholder="시작"
                        value={qNumStart}
                        onChange={(e) => {
                          setQNumStart(e.target.value);
                          setQNumPreset('all');
                          setIsFilterActive(true);
                        }}
                        className="w-13 px-1.5 py-0.5 text-center text-xs font-bold border border-slate-300 rounded focus:border-indigo-500 focus:outline-none bg-white"
                        min={1}
                      />
                      <span className="text-slate-400 font-bold">~</span>
                      <input
                        type="number"
                        placeholder="끝"
                        value={qNumEnd}
                        onChange={(e) => {
                          setQNumEnd(e.target.value);
                          setQNumPreset('all');
                          setIsFilterActive(true);
                        }}
                        className="w-13 px-1.5 py-0.5 text-center text-xs font-bold border border-slate-300 rounded focus:border-indigo-500 focus:outline-none bg-white"
                        min={1}
                      />
                      <span className="text-[11px] text-slate-500 font-bold">번</span>

                      {isFilterActive && (
                        <button
                          type="button"
                          onClick={() => {
                            setQNumPreset('all');
                            setQNumStart('');
                            setQNumEnd('');
                            setIsFilterActive(false);
                          }}
                          className="text-[10px] text-slate-400 hover:text-rose-500 underline ml-1 cursor-pointer"
                        >
                          초기화
                        </button>
                      )}
                    </div>

                    {/* 일괄 담기 버튼 */}
                    {(() => {
                      const matchedItems = bankItems.filter(isItemMatchedFilter);
                      const currentIds = new Set(selectedFiles.map(f => f.drive_id));
                      const unaddedMatchedCount = matchedItems.filter(i => !currentIds.has(i.drive_id)).length;

                      return (
                        <button
                          type="button"
                          onClick={() => handleAddFilteredToBasket(bankItems)}
                          disabled={matchedItems.length === 0}
                          className={`px-2.5 py-1 rounded-lg text-xs font-black flex items-center gap-1 transition-all cursor-pointer shadow-2xs ${
                            isFilterActive
                              ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white hover:opacity-95'
                              : 'bg-violet-100 text-violet-800 hover:bg-violet-200'
                          }`}
                          title="조건에 맞는 모든 문제를 바구니에 담습니다"
                        >
                          <Sparkles size={13} />
                          <span>
                            {isFilterActive ? '조건 매칭 문제 쏙 담기' : '전체 문제 일괄 담기'}
                            {unaddedMatchedCount > 0 ? ` (${unaddedMatchedCount}개)` : ' (담김 완료)'}
                          </span>
                        </button>
                      );
                    })()}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto max-h-[460px] pr-2 scrollbar-thin space-y-2">
                  {loadingBank ? (
                    <div className="p-8 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
                      <Loader2 size={24} className="animate-spin text-violet-600" />
                      <span>시험 DB를 불러오는 중입니다...</span>
                    </div>
                  ) : bankCategories.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-400 space-y-3">
                      <AlertCircle size={32} className="mx-auto text-amber-500 opacity-50" />
                      <p className="font-bold">{bankGradeFilter === 'ALL' ? '등록된' : `${bankGradeFilter}에 등록된`} 시험자료가 없습니다.</p>
                      <p className="text-[11px] text-slate-400">
                        상단의 <strong>[테스트자료 관리]</strong> 메뉴에서 원천 DB 문제를 카테고리에 먼저 담아주세요!
                      </p>
                    </div>
                  ) : (
                    bankCategories.map(cat => {
                      const isExpanded = expandedCategories.has(cat.id);
                      const itemsInCat = bankItems.filter(i => i.category_id === cat.id);
                      const matchedInCat = isFilterActive ? itemsInCat.filter(isItemMatchedFilter) : itemsInCat;
                      const currentIds = new Set(selectedFiles.map(f => f.drive_id));
                      const catInBasketCount = itemsInCat.filter(i => currentIds.has(i.drive_id)).length;

                      return (
                        <div key={cat.id} className="border border-slate-200 rounded-xl bg-white overflow-hidden shadow-2xs">
                          {/* 카테고리 헤더 */}
                          <div
                            onClick={() => toggleCategoryExpand(cat.id)}
                            className="flex items-center justify-between p-2.5 hover:bg-slate-50 cursor-pointer select-none transition-colors"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {isExpanded ? <ChevronDown size={14} className="text-slate-400 shrink-0" /> : <ChevronRight size={14} className="text-slate-400 shrink-0" />}
                              <Folder size={16} className="text-indigo-600 shrink-0" />
                              <span className="font-black text-xs text-slate-800 truncate">{cat.name}</span>
                              <span className="text-[10px] text-indigo-600 bg-indigo-50 px-1.5 py-0.2 rounded font-bold shrink-0">
                                {itemsInCat.length}문제
                              </span>
                              {catInBasketCount > 0 && (
                                <span className="text-[10px] text-violet-700 bg-violet-50 border border-violet-200 px-1.5 py-0.2 rounded font-bold shrink-0">
                                  담김 {catInBasketCount}/{itemsInCat.length}
                                </span>
                              )}
                              {isFilterActive && (
                                <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded font-bold shrink-0">
                                  매칭 {matchedInCat.length}개
                                </span>
                              )}
                            </div>

                            {itemsInCat.length > 0 && (
                              <div className="flex items-center gap-1.5 shrink-0 ml-2" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={() => handleSelectAllInCategory(cat.id)}
                                  className="px-2 py-0.5 bg-violet-50 text-violet-700 hover:bg-violet-600 hover:text-white rounded text-[10px] font-bold transition-all cursor-pointer"
                                  title={isFilterActive ? "이 카테고리에서 필터 매칭된 문제들 담기" : "이 카테고리의 모든 문제 담기"}
                                >
                                  {isFilterActive ? `+ 필터 매칭 담기 (${matchedInCat.length})` : '+ 전체 담기'}
                                </button>
                              </div>
                            )}
                          </div>

                          {/* 카테고리 내부: 소단원 폴더별 그룹 렌더링 */}
                          {isExpanded && itemsInCat.length > 0 && (() => {
                            // 소단원 폴더별 그룹핑
                            const folderMap = new Map<string, TestBankItem[]>();
                            itemsInCat.forEach(item => {
                              const folderKey = item.folder_name || '기본 폴더';
                              if (!folderMap.has(folderKey)) {
                                folderMap.set(folderKey, []);
                              }
                              folderMap.get(folderKey)!.push(item);
                            });

                            // 소단원 폴더 자연어 정렬 (예: 5.1, 5.2, 5.10...)
                            const sortedFolderKeys = Array.from(folderMap.keys()).sort((a, b) => compareNatural(a, b));

                            // 모든 서브 폴더가 펼쳐져 있는지 확인
                            const allSubKeys = sortedFolderKeys.map(k => `${cat.id}__${k}`);
                            const areAllSubExpanded = allSubKeys.length > 0 && allSubKeys.every(k => {
                              return subFolderExpandState[k] !== undefined
                                ? subFolderExpandState[k]
                                : (sortedFolderKeys.length === 1);
                            });

                            return (
                              <div className="p-2 border-t border-slate-100 bg-slate-50/50 space-y-2">
                                {/* 소단원 툴바: 폴더 수 & 전체 펼치기/접기 */}
                                {sortedFolderKeys.length > 1 && (
                                  <div className="flex items-center justify-between px-1 text-[11px] text-slate-500 font-bold">
                                    <span>📁 소단원 {sortedFolderKeys.length}개 단원</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSubFolderExpandState(prev => {
                                          const next = { ...prev };
                                          allSubKeys.forEach(k => {
                                            next[k] = !areAllSubExpanded;
                                          });
                                          return next;
                                        });
                                      }}
                                      className="text-[10px] text-indigo-600 hover:text-indigo-800 underline cursor-pointer"
                                    >
                                      {areAllSubExpanded ? '모든 폴더 접기' : '모든 폴더 펼치기'}
                                    </button>
                                  </div>
                                )}

                                {/* 소단원 폴더 카드 리스트 */}
                                {sortedFolderKeys.map(folderName => {
                                  const folderItems = folderMap.get(folderName)!;
                                  // 폴더 내 문항 번호 -> 이름 자연어 정렬
                                  const sortedFolderItems = [...folderItems].sort((a, b) => {
                                    const qA = parseQuestionNumber(a);
                                    const qB = parseQuestionNumber(b);
                                    if (qA !== qB) return qA - qB;
                                    return compareNatural(a.name, b.name);
                                  });

                                  const visibleItems = isFilterActive
                                    ? sortedFolderItems.filter(isItemMatchedFilter)
                                    : sortedFolderItems;

                                  const folderInBasketCount = sortedFolderItems.filter(i => currentIds.has(i.drive_id)).length;
                                  const isFolderAllInBasket = sortedFolderItems.length > 0 && folderInBasketCount === sortedFolderItems.length;

                                  const folderKey = `${cat.id}__${folderName}`;
                                  // 폴더가 1개뿐이거나 사용자가 펼친 경우 열림 (사용자가 직접 토글한 경우 그 상태 우선 반영)
                                  const isSubExpanded = subFolderExpandState[folderKey] !== undefined
                                    ? subFolderExpandState[folderKey]
                                    : (sortedFolderKeys.length === 1);

                                  return (
                                    <div
                                      key={folderKey}
                                      className="border border-slate-200 rounded-lg bg-white overflow-hidden shadow-2xs"
                                    >
                                      {/* 소단원 헤더 */}
                                      <div
                                        onClick={() => toggleSubFolderExpand(folderKey, isSubExpanded)}
                                        className="flex items-center justify-between p-2 hover:bg-slate-50 cursor-pointer select-none transition-colors"
                                      >
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          {isSubExpanded ? (
                                            <ChevronDown size={13} className="text-slate-400 shrink-0" />
                                          ) : (
                                            <ChevronRight size={13} className="text-slate-400 shrink-0" />
                                          )}
                                          <Folder size={14} className="text-indigo-500 shrink-0" />
                                          <span className="font-bold text-xs text-slate-800 truncate">
                                            {folderName}
                                          </span>
                                          <span className="text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded font-semibold shrink-0">
                                            {folderItems.length}문제
                                          </span>

                                          {/* 바구니 담김 상태 배지 */}
                                          {folderInBasketCount > 0 && (
                                            <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold shrink-0 ${
                                              isFolderAllInBasket
                                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                : 'bg-violet-50 text-violet-700 border border-violet-200'
                                            }`}>
                                              담김 {folderInBasketCount}/{folderItems.length}
                                            </span>
                                          )}

                                          {/* 필터 활성 시 매칭 개수 배지 */}
                                          {isFilterActive && (
                                            <span className="text-[10px] px-1.5 py-0.2 rounded font-bold shrink-0 bg-amber-50 text-amber-700 border border-amber-200">
                                              매칭 {visibleItems.length}개
                                            </span>
                                          )}
                                        </div>

                                        {/* 폴더 일괄 담기 / 비우기 버튼 */}
                                        <div className="flex items-center gap-1 shrink-0 ml-2" onClick={(e) => e.stopPropagation()}>
                                          <button
                                            type="button"
                                            onClick={() => handleToggleFolderToBasket(folderItems)}
                                            className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                              isFolderAllInBasket
                                                ? 'bg-rose-50 text-rose-600 hover:bg-rose-100 border border-rose-200'
                                                : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white border border-indigo-200'
                                            }`}
                                            title={isFolderAllInBasket ? '이 폴더의 문제들을 바구니에서 제외' : `이 폴더(${folderName})의 문제들을 바구니에 담기`}
                                          >
                                            {isFolderAllInBasket ? '비우기' : `+ ${folderName} 담기`}
                                          </button>
                                        </div>
                                      </div>

                                      {/* 소단원 내부 문항 목록 */}
                                      {isSubExpanded && (
                                        <div className="p-1.5 border-t border-slate-100 bg-slate-50/40 space-y-1">
                                          {visibleItems.length === 0 ? (
                                            <div className="text-[11px] text-slate-400 py-2 text-center font-medium">
                                              조건에 매칭되는 문제가 없습니다.
                                            </div>
                                          ) : (
                                            visibleItems.map(item => {
                                              const isSelected = selectedFiles.some(f => f.drive_id === item.drive_id);
                                              return (
                                                <div
                                                  key={item.id}
                                                  onClick={() => {
                                                    const fullPath = getFullSourcePath(item);
                                                    toggleSelectFile({
                                                      drive_id: item.drive_id,
                                                      name: item.name,
                                                      question_image_drive_id: item.question_image_drive_id,
                                                      folder_name: fullPath || item.folder_name,
                                                      folder_path: fullPath || item.folder_path,
                                                      question_number: item.question_number,
                                                      display_name: item.display_name,
                                                    });
                                                  }}
                                                  className={`flex items-center justify-between p-1.5 rounded-lg cursor-pointer transition-colors text-xs select-none ${
                                                    isSelected
                                                      ? 'bg-violet-50 text-violet-700 font-bold border border-violet-200'
                                                      : 'hover:bg-white text-slate-600'
                                                  }`}
                                                >
                                                  <div className="flex items-center gap-1.5 truncate flex-1 min-w-0">
                                                    {isSelected ? (
                                                      <CheckSquare size={14} className="text-violet-600 shrink-0" />
                                                    ) : (
                                                      <Square size={14} className="text-slate-300 shrink-0" />
                                                    )}
                                                    <FileText size={13} className={isSelected ? 'text-violet-600' : 'text-slate-400'} />
                                                    {item.question_number && (
                                                      <span className="px-1.5 py-0.2 bg-violet-100 text-violet-800 rounded text-[10px] font-black shrink-0">
                                                        {item.question_number}번
                                                      </span>
                                                    )}
                                                    <span className="truncate">{item.name}</span>
                                                  </div>
                                                  {isSelected && (
                                                    <span className="text-[10px] text-emerald-600 font-bold shrink-0 ml-1 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-100">
                                                      담김
                                                    </span>
                                                  )}
                                                </div>
                                              );
                                            })
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* 우측: 선택된 시험지 문항 바구니 (순서 변경 / 삭제 / 추출 트리거) */}
              <div className="border border-slate-200 rounded-2xl p-4 flex flex-col bg-white">
                <div className="flex items-center justify-between mb-3 pb-3 border-b border-slate-200">
                  <span className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                    <FileCheck size={16} className="text-violet-600" />
                    시험지 문항 구성 바구니 ({selectedFiles.length}개)
                  </span>

                  {selectedFiles.length > 0 && (
                    <button
                      onClick={() => { setSelectedFiles([]); setExtractedQuestions([]); setExtractionDone(false); }}
                      className="text-[11px] text-slate-400 hover:text-rose-500 font-bold transition-colors"
                    >
                      전체 비우기
                    </button>
                  )}
                </div>

                {/* 🌟 바구니 정렬 컨트롤 바: 자동 오름차순, 자동 내림차순, 수동 */}
                {selectedFiles.length > 0 && (
                  <div className="flex items-center justify-between bg-slate-50 border border-slate-200 p-2 rounded-xl text-xs gap-2 mb-3 flex-wrap">
                    <div className="flex items-center gap-1.5 text-slate-500 font-bold text-[11px]">
                      <ArrowUpDown size={14} className="text-violet-600" />
                      <span>폴더/회차 정렬:</span>
                    </div>

                    <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200 shadow-2xs">
                      <button
                        type="button"
                        onClick={() => handleSortBasket('round_asc')}
                        className={`px-2.5 py-1 rounded-md font-black text-[11px] transition-all flex items-center gap-1 cursor-pointer ${
                          basketSortMode === 'round_asc'
                            ? 'bg-violet-600 text-white shadow-2xs scale-102'
                            : 'text-slate-600 hover:text-violet-700 hover:bg-slate-50'
                        }`}
                        title="폴더/회차 오름차순 정렬 (5.1 → 5.2 ... 5.10 / 폴더 내 문항 번호 1번→2번)"
                      >
                        <ArrowUp size={12} />
                        자동 오름차순 (5.1→5.10)
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSortBasket('round_desc')}
                        className={`px-2.5 py-1 rounded-md font-black text-[11px] transition-all flex items-center gap-1 cursor-pointer ${
                          basketSortMode === 'round_desc'
                            ? 'bg-violet-600 text-white shadow-2xs scale-102'
                            : 'text-slate-600 hover:text-violet-700 hover:bg-slate-50'
                        }`}
                        title="폴더/회차 내림차순 정렬 (5.10 → 5.9 ... 5.1 / 폴더 내 문항 번호 1번→2번)"
                      >
                        <ArrowDown size={12} />
                        자동 내림차순
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSortBasket('manual')}
                        className={`px-2.5 py-1 rounded-md font-black text-[11px] transition-all flex items-center gap-1 cursor-pointer ${
                          basketSortMode === 'manual'
                            ? 'bg-slate-800 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                        }`}
                        title="화살표(↑, ↓)를 눌러 사용자가 직접 순서를 변경하는 수동 모드"
                      >
                        수동
                      </button>
                    </div>
                  </div>
                )}

                {selectedFiles.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-400 space-y-2">
                    <CheckSquare size={32} className="opacity-30" />
                    <p className="text-xs font-bold">왼쪽 시험 DB 카테고리에서 시험에 넣을 문제를 선택해주세요.</p>
                  </div>
                ) : (
                  <div className="flex-1 overflow-y-auto max-h-[350px] space-y-2 pr-1 scrollbar-thin">
                    {selectedFiles.map((file, idx) => (
                      <div
                        key={file.drive_id}
                        className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 transition-colors text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="w-5 h-5 rounded-md bg-violet-600 text-white font-black flex items-center justify-center text-[10px] shrink-0">
                            {idx + 1}
                          </span>
                          {file.folder_name && (
                            <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded text-[10px] font-black shrink-0">
                              {file.folder_name}
                            </span>
                          )}
                          {file.question_number && (
                            <span className="px-1.5 py-0.5 bg-violet-100 text-violet-800 rounded text-[10px] font-black shrink-0">
                              {file.question_number}번
                            </span>
                          )}
                          <span className="font-bold text-slate-800 truncate">{file.name}</span>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => moveFileUp(idx)}
                            disabled={idx === 0}
                            className="p-1 hover:bg-white rounded text-slate-400 hover:text-slate-700 disabled:opacity-30 transition-all"
                            title="위로 이동"
                          >
                            <ArrowUp size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveFileDown(idx)}
                            disabled={idx === selectedFiles.length - 1}
                            className="p-1 hover:bg-white rounded text-slate-400 hover:text-slate-700 disabled:opacity-30 transition-all"
                            title="아래로 이동"
                          >
                            <ArrowDown size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeSelectedFile(file.drive_id)}
                            className="p-1 hover:bg-rose-100 rounded text-slate-400 hover:text-rose-600 transition-all ml-1"
                            title="제거"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* 문제 추출 버튼 */}
                {selectedFiles.length > 0 && (
                  <div className="pt-4 border-t border-slate-200 mt-auto">
                    <button
                      type="button"
                      onClick={handleExtractQuestions}
                      disabled={isExtracting}
                      className={`w-full py-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 ${
                        extractionDone
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-300'
                          : 'bg-violet-600 hover:bg-violet-700 text-white shadow-md shadow-violet-200'
                      }`}
                    >
                      {isExtracting ? (
                        <>
                          <Loader2 size={16} className="animate-spin" />
                          <span>문제 이미지 & 정답 자동 분석 중...</span>
                        </>
                      ) : extractionDone ? (
                        <>
                          <Check size={16} />
                          <span>문제 분석 완료 (다시 분석하려면 클릭)</span>
                        </>
                      ) : (
                        <>
                          <Sparkles size={16} />
                          <span>선택한 {selectedFiles.length}개 문제 이미지 및 정답 추출하기</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* 추출 결과 미리보기 및 정답 확인/수정 패널 */}
            {extractionDone && extractedQuestions.length > 0 && (
              <div className="bg-violet-50/50 border border-violet-200/80 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-violet-800 font-black text-sm">
                    <Sparkles size={18} className="text-violet-600" />
                    <span>추출된 문항 정보 & 정답 검토 (직접 수정 가능)</span>
                  </div>
                  <span className="text-xs text-slate-500">
                    * 학생 제출 시 이 정답을 기준으로 자동 채점됩니다.
                  </span>
                </div>

                {/* 🌟 문항 배점 및 양방향 스마트 보정 툴바 */}
                <div className="bg-white p-4 rounded-2xl border border-violet-100 shadow-xs space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    {/* 좌측: 모드 선택 (자동 / 수동) 및 원클릭 버튼 */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-black text-slate-700 mr-0.5">배점 설정:</span>
                      <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-xs font-black">
                        <button
                          type="button"
                          onClick={() => {
                            setPointsMode('auto');
                            handleApplyAutoPoints();
                          }}
                          className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                            pointsMode === 'auto'
                              ? 'bg-violet-600 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          🤖 자동 균등
                        </button>
                        <button
                          type="button"
                          onClick={() => setPointsMode('manual')}
                          className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                            pointsMode === 'manual'
                              ? 'bg-violet-600 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          ✍️ 수동 조절
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={handleApplySmart100Points}
                        className="px-3 py-1.5 text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
                        title="기본 균등 배점 후 부족분을 뒷번호 문항에 자동 분배하여 1초 만에 100.0점을 완성합니다"
                      >
                        <Sparkles size={13} className="text-amber-600" />
                        <span>⚡ 100점 원클릭 완성</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleApplyAutoPoints}
                        className="px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl flex items-center gap-1 transition-colors cursor-pointer"
                        title="모든 문항을 균등 배점 기본값으로 초기화합니다"
                      >
                        <RotateCcw size={12} />
                        <span>균등 리셋</span>
                      </button>

                      <div className="h-5 w-px bg-slate-200 mx-1 hidden sm:block" />

                      {/* 🌟 [신규] 배점 템플릿 보관함 & 원클릭 적용 버튼 */}
                      <button
                        type="button"
                        onClick={() => setIsScoreTemplateModalOpen(true)}
                        className="px-3 py-1.5 text-xs font-black text-violet-800 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded-xl flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                        title="저장된 배점 템플릿 목록을 확인하고 원클릭(딸깍)으로 일괄 적용합니다"
                      >
                        <FolderKanban size={13} className="text-violet-600" />
                        <span>📁 배점 템플릿</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (extractedQuestions.length === 0) {
                            alert('저장할 문항이 없습니다.');
                            return;
                          }
                          setIsScoreTemplateModalOpen(true);
                        }}
                        className="px-3 py-1.5 text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                        title="현재 설정된 배점을 새 템플릿으로 저장합니다"
                      >
                        <BookmarkPlus size={13} className="text-slate-600" />
                        <span>💾 현재 배점 저장</span>
                      </button>
                    </div>

                    {/* 우측: 총점 상태 배지 및 보정 트리거 버튼 */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {/* 총점 신호등 배지 */}
                      <div className={`px-3.5 py-1.5 rounded-xl border font-black text-xs flex items-center gap-1.5 ${
                        pointsDiff === 0
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : pointsDiff > 0
                          ? 'bg-amber-50 text-amber-800 border-amber-300 animate-pulse'
                          : 'bg-rose-50 text-rose-800 border-rose-300'
                      }`}>
                        {pointsDiff === 0 ? (
                          <>
                            <Check size={14} className="text-emerald-600" />
                            <span>총점: {totalPoints.toFixed(1)} / 100.0점 (완벽)</span>
                          </>
                        ) : pointsDiff > 0 ? (
                          <>
                            <AlertCircle size={14} className="text-amber-600" />
                            <span>총점: {totalPoints.toFixed(1)} / 100.0점 (+{pointsDiff.toFixed(1)}점 부족)</span>
                          </>
                        ) : (
                          <>
                            <AlertCircle size={14} className="text-rose-600" />
                            <span>총점: {totalPoints.toFixed(1)} / 100.0점 (-{Math.abs(pointsDiff).toFixed(1)}점 초과)</span>
                          </>
                        )}
                      </div>

                      {/* ➕ 올리는 보정 버튼 (부족 시 활성화) */}
                      {pointsDiff > 0 && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (adjustMode === 'add') {
                                setAdjustMode('none');
                                setSelectedAdjustIndices(new Set());
                              } else {
                                setAdjustMode('add');
                                setSelectedAdjustIndices(new Set());
                              }
                            }}
                            className={`px-3 py-1.5 text-xs font-black rounded-xl border transition-all cursor-pointer flex items-center gap-1 ${
                              adjustMode === 'add'
                                ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-xs'
                                : 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200'
                            }`}
                          >
                            <span>{adjustMode === 'add' ? '✖ 보정 취소' : '➕ 올리는 보정'}</span>
                          </button>

                          {/* 미세 올림 버튼 */}
                          <button
                            type="button"
                            onClick={() => {
                              if (adjustMode === 'micro_add') {
                                setAdjustMode('none');
                              } else {
                                setAdjustMode('micro_add');
                                setSelectedAdjustIndices(new Set());
                              }
                            }}
                            className={`px-2.5 py-1.5 text-xs font-black rounded-xl border transition-all cursor-pointer flex items-center gap-1 ${
                              adjustMode === 'micro_add'
                                ? 'bg-amber-600 text-white border-amber-700 shadow-xs animate-bounce'
                                : 'bg-white text-amber-800 border-amber-300 hover:bg-amber-50'
                            }`}
                            title="남은 부족분을 더할 1개 문항을 바로 클릭합니다"
                          >
                            <span>🎯 미세 올림 (+{pointsDiff.toFixed(1)})</span>
                          </button>
                        </div>
                      )}

                      {/* ➖ 깎는 보정 버튼 (초과 시 활성화) */}
                      {pointsDiff < 0 && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (adjustMode === 'subtract') {
                                setAdjustMode('none');
                                setSelectedAdjustIndices(new Set());
                              } else {
                                setAdjustMode('subtract');
                                setSelectedAdjustIndices(new Set());
                              }
                            }}
                            className={`px-3 py-1.5 text-xs font-black rounded-xl border transition-all cursor-pointer flex items-center gap-1 ${
                              adjustMode === 'subtract'
                                ? 'bg-rose-600 text-white border-rose-700 shadow-xs'
                                : 'bg-rose-100 text-rose-900 border-rose-300 hover:bg-rose-200'
                            }`}
                          >
                            <span>{adjustMode === 'subtract' ? '✖ 깎기 취소' : '➖ 깎는 보정'}</span>
                          </button>

                          {/* 미세 깎기 버튼 */}
                          <button
                            type="button"
                            onClick={() => {
                              if (adjustMode === 'micro_sub') {
                                setAdjustMode('none');
                              } else {
                                setAdjustMode('micro_sub');
                                setSelectedAdjustIndices(new Set());
                              }
                            }}
                            className={`px-2.5 py-1.5 text-xs font-black rounded-xl border transition-all cursor-pointer flex items-center gap-1 ${
                              adjustMode === 'micro_sub'
                                ? 'bg-rose-700 text-white border-rose-800 shadow-xs animate-bounce'
                                : 'bg-white text-rose-800 border-rose-300 hover:bg-rose-50'
                            }`}
                            title="초과분을 깎을 1개 문항을 바로 클릭합니다"
                          >
                            <span>🎯 미세 깎기 (-{Math.abs(pointsDiff).toFixed(1)})</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 🌟 [유형 상황] 객관식, 단답형, 서술형 문항 수 및 배점 실시간 정보 바 */}
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between flex-wrap gap-2 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      {/* 유형 상황 라벨 */}
                      <span className="font-black text-slate-700 flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 shadow-2xs">
                        <Layers size={13} className="text-violet-600" />
                        <span>유형 상황</span>
                      </span>

                      {/* 객관식 뱃지 */}
                      <button
                        type="button"
                        onClick={() => setHighlightQuestionType(prev => prev === 'MULTIPLE' ? 'ALL' : 'MULTIPLE')}
                        className={`px-3 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                          highlightQuestionType === 'MULTIPLE'
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs font-black ring-2 ring-indigo-300'
                            : 'bg-indigo-50/80 text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                        }`}
                        title="클릭 시 객관식 문항만 강조"
                      >
                        <span className={`w-2 h-2 rounded-full ${highlightQuestionType === 'MULTIPLE' ? 'bg-white' : 'bg-indigo-600'}`}></span>
                        <span>객관식</span>
                        <strong className="font-black">({questionTypeStats.multiple.count}문항)</strong>
                        <span className={`text-[10px] ${highlightQuestionType === 'MULTIPLE' ? 'text-indigo-100' : 'text-indigo-600 font-semibold'}`}>
                          {questionTypeStats.multiple.points.toFixed(1)}점
                        </span>
                      </button>

                      {/* 단답형 뱃지 */}
                      <button
                        type="button"
                        onClick={() => setHighlightQuestionType(prev => prev === 'SHORT' ? 'ALL' : 'SHORT')}
                        className={`px-3 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                          highlightQuestionType === 'SHORT'
                            ? 'bg-violet-600 text-white border-violet-600 shadow-xs font-black ring-2 ring-violet-300'
                            : 'bg-violet-50/80 text-violet-800 border-violet-200 hover:bg-violet-100'
                        }`}
                        title="클릭 시 단답형 문항만 강조"
                      >
                        <span className={`w-2 h-2 rounded-full ${highlightQuestionType === 'SHORT' ? 'bg-white' : 'bg-violet-600'}`}></span>
                        <span>단답형</span>
                        <strong className="font-black">({questionTypeStats.short.count}문항)</strong>
                        <span className={`text-[10px] ${highlightQuestionType === 'SHORT' ? 'text-violet-100' : 'text-violet-600 font-semibold'}`}>
                          {questionTypeStats.short.points.toFixed(1)}점
                        </span>
                      </button>

                      {/* 서술형 뱃지 */}
                      <button
                        type="button"
                        onClick={() => setHighlightQuestionType(prev => prev === 'DESCRIPTIVE' ? 'ALL' : 'DESCRIPTIVE')}
                        className={`px-3 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                          highlightQuestionType === 'DESCRIPTIVE'
                            ? 'bg-amber-600 text-white border-amber-600 shadow-xs font-black ring-2 ring-amber-300'
                            : 'bg-amber-50/80 text-amber-900 border-amber-300 hover:bg-amber-100'
                        }`}
                        title="클릭 시 서술형 문항만 강조"
                      >
                        <span className={`w-2 h-2 rounded-full ${highlightQuestionType === 'DESCRIPTIVE' ? 'bg-white' : 'bg-amber-600'}`}></span>
                        <span>서술형</span>
                        <strong className="font-black">({questionTypeStats.descriptive.count}문항)</strong>
                        <span className={`text-[10px] ${highlightQuestionType === 'DESCRIPTIVE' ? 'text-amber-100' : 'text-amber-800 font-semibold'}`}>
                          {questionTypeStats.descriptive.points.toFixed(1)}점
                        </span>
                      </button>

                      {/* 하이라이트 활성 시 전체보기 해제 버튼 */}
                      {highlightQuestionType !== 'ALL' && (
                        <button
                          type="button"
                          onClick={() => setHighlightQuestionType('ALL')}
                          className="px-2 py-1 rounded-lg text-[10px] font-bold text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                        >
                          ✕ 필터 해제
                        </button>
                      )}
                    </div>

                    {/* 총 문항 및 총 배점 실시간 요약 */}
                    <div className="flex items-center gap-2">
                      <div className="px-3 py-1 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 font-bold text-[11px] flex items-center gap-1.5 shadow-2xs">
                        <FileText size={12} className="text-slate-500" />
                        <span>총 <strong className="font-black text-slate-900">{questionTypeStats.totalCount}문항</strong></span>
                        <span className="text-slate-300">|</span>
                        <span>배점합 <strong className="font-black text-violet-700">{questionTypeStats.totalPoints.toFixed(1)}점</strong></span>
                      </div>
                    </div>
                  </div>

                  {/* 보정 활성 상태 안내 배너 */}
                  {adjustMode !== 'none' && (
                    <div className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-3 flex-wrap ${
                      adjustMode === 'add' || adjustMode === 'micro_add'
                        ? 'bg-amber-50 text-amber-900 border-amber-300'
                        : 'bg-rose-50 text-rose-900 border-rose-300'
                    }`}>
                      <div className="flex items-center gap-2">
                        <Sparkles size={16} className={adjustMode.includes('add') ? 'text-amber-600' : 'text-rose-600'} />
                        {adjustMode === 'micro_add' ? (
                          <span>🎯 <strong>미세 올림 모드 활성</strong>: 잔여 부족분 <strong>+{pointsDiff.toFixed(1)}점</strong>을 더할 <strong>1개 문항</strong>을 아래 카드에서 클릭하세요!</span>
                        ) : adjustMode === 'micro_sub' ? (
                          <span>🎯 <strong>미세 깎기 모드 활성</strong>: 잔여 초과분 <strong>-{Math.abs(pointsDiff).toFixed(1)}점</strong>을 깎을 <strong>1개 문항</strong>을 아래 카드에서 클릭하세요!</span>
                        ) : adjustMode === 'add' ? (
                          <span>
                            {selectedAdjustIndices.size === 0 ? (
                              <span>부족한 <strong>+{pointsDiff.toFixed(1)}점</strong>을 분배할 문항들을 아래 카드에서 콕콕 클릭해 선택하세요!</span>
                            ) : (
                              <span>
                                선택한 <strong>{selectedAdjustIndices.size}개</strong> 문항에 각각 <strong>+{(Math.floor(pointsDiff10 / selectedAdjustIndices.size) / 10).toFixed(1)}점</strong> 분배 
                                (적용 후 남는 잔여: {((pointsDiff10 - Math.floor(pointsDiff10 / selectedAdjustIndices.size) * selectedAdjustIndices.size) / 10).toFixed(1)}점)
                              </span>
                            )}
                          </span>
                        ) : (
                          <span>
                            {selectedAdjustIndices.size === 0 ? (
                              <span>초과된 <strong>-{Math.abs(pointsDiff).toFixed(1)}점</strong>을 깎을 문항들을 아래 카드에서 콕콕 클릭해 선택하세요!</span>
                            ) : (
                              <span>
                                선택한 <strong>{selectedAdjustIndices.size}개</strong> 문항에서 각각 <strong>-{(Math.floor(Math.abs(pointsDiff10) / selectedAdjustIndices.size) / 10).toFixed(1)}점</strong> 차감 
                                (적용 후 남는 초과: {((Math.abs(pointsDiff10) - Math.floor(Math.abs(pointsDiff10) / selectedAdjustIndices.size) * selectedAdjustIndices.size) / 10).toFixed(1)}점)
                              </span>
                            )}
                          </span>
                        )}
                      </div>

                      {(adjustMode === 'add' || adjustMode === 'subtract') && selectedAdjustIndices.size > 0 && (
                        <button
                          type="button"
                          onClick={handleExecuteBatchAdjustment}
                          className="px-3.5 py-1.5 bg-violet-600 text-white rounded-lg font-black hover:bg-violet-700 shadow-xs transition-all cursor-pointer text-xs"
                        >
                          {adjustMode === 'add' ? '선택 문항에 점수 가산 확정' : '선택 문항에서 점수 차감 확정'}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {extractedQuestions.map((q, idx) => {
                    const isDescriptive = q.question_type === 'DESCRIPTIVE' || !!q.is_descriptive;
                    const isMultiple = q.question_type === 'MULTIPLE' || (!q.question_type && !isDescriptive && /^[1-5]$/.test(String(q.answer || '').trim()));
                    const currentType = isDescriptive ? 'DESCRIPTIVE' : isMultiple ? 'MULTIPLE' : 'SHORT';
                    const isTypeMatched = highlightQuestionType === 'ALL' || highlightQuestionType === currentType;
                    const isTypeDimmed = highlightQuestionType !== 'ALL' && !isTypeMatched;

                    return (
                      <div
                        key={q.id || idx}
                        onClick={() => {
                          if (adjustMode !== 'none') {
                            handleToggleAdjustQuestion(idx);
                          }
                        }}
                        className={`bg-white p-3.5 rounded-xl border shadow-xs space-y-2.5 text-xs transition-all relative ${
                          adjustMode !== 'none'
                            ? 'cursor-pointer hover:border-violet-400'
                            : ''
                        } ${
                          selectedAdjustIndices.has(idx)
                            ? 'ring-2 ring-violet-500 border-violet-500 bg-violet-50/30 shadow-md'
                            : isTypeDimmed
                            ? 'border-slate-200 opacity-40 grayscale-30'
                            : highlightQuestionType !== 'ALL' && isTypeMatched
                            ? 'ring-2 ring-violet-400 border-violet-400 bg-violet-50/20 shadow-md'
                            : 'border-violet-100'
                        }`}
                      >
                      {/* 문항 헤더: 번호 및 유형 세그먼트 */}
                      <div className="flex items-center justify-between gap-1 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-black text-violet-700">문항 {idx + 1}</span>
                          {Array.isArray(q.choices) && q.choices.length === 5 ? (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[9px] font-black border border-indigo-200">
                              ✨ 보기 5개{/^[1-5]$/.test(String(q.answer || '').trim()) ? ` · ${CIRCLED_NUMBERS[Number(q.answer) - 1]}` : ''}
                            </span>
                          ) : q.is_descriptive ? (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-black border border-amber-300 flex items-center gap-0.5">
                              ✍️ 서술형
                            </span>
                          ) : isMultiple ? (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[9px] font-black">
                              객관식{/^[1-5]$/.test(String(q.answer || '').trim()) ? ` · ${CIRCLED_NUMBERS[Number(q.answer) - 1]}` : ''}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[9px] font-bold">
                              단답형
                            </span>
                          )}

                          {/* 보정 모드 시 배지/버튼 */}
                          {adjustMode !== 'none' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleAdjustQuestion(idx);
                              }}
                              className={`px-1.5 py-0.5 rounded text-[9px] font-black border transition-all cursor-pointer ${
                                adjustMode.startsWith('micro')
                                  ? 'bg-amber-500 text-slate-950 border-amber-600 animate-pulse'
                                  : selectedAdjustIndices.has(idx)
                                  ? 'bg-violet-600 text-white border-violet-700 shadow-2xs'
                                  : 'bg-white text-violet-700 border-violet-300 hover:bg-violet-50'
                              }`}
                            >
                              {adjustMode === 'micro_add'
                                ? `🎯 +${pointsDiff.toFixed(1)}점`
                                : adjustMode === 'micro_sub'
                                ? `🎯 -${Math.abs(pointsDiff).toFixed(1)}점`
                                : selectedAdjustIndices.has(idx)
                                ? '✓ 선택됨'
                                : '+ 선택'}
                            </button>
                          )}
                        </div>

                        {/* 유형 선택 버튼 세트 */}
                        <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-[10px] font-black">
                          <button
                            type="button"
                            onClick={() => handleChangeQuestionType(idx, 'MULTIPLE')}
                            className={`px-1.5 py-0.5 rounded transition-all cursor-pointer ${
                              q.question_type === 'MULTIPLE' || (!q.question_type && !q.is_descriptive && /^[1-5]$/.test(q.answer))
                                ? 'bg-indigo-600 text-white shadow-2xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            객관식
                          </button>
                          <button
                            type="button"
                            onClick={() => handleChangeQuestionType(idx, 'SHORT')}
                            className={`px-1.5 py-0.5 rounded transition-all cursor-pointer ${
                              q.question_type === 'SHORT' || (!q.question_type && !q.is_descriptive && !/^[1-5]$/.test(q.answer))
                                ? 'bg-violet-600 text-white shadow-2xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            단답형
                          </button>
                          <button
                            type="button"
                            onClick={() => handleChangeQuestionType(idx, 'DESCRIPTIVE')}
                            className={`px-1.5 py-0.5 rounded transition-all cursor-pointer ${
                              q.question_type === 'DESCRIPTIVE' || q.is_descriptive
                                ? 'bg-amber-500 text-slate-950 font-extrabold shadow-2xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            서술형
                          </button>
                        </div>
                      </div>

                      {/* 🌟 문항 배점 입력 및 스텝 증감 UI */}
                      <div className="flex items-center justify-between bg-slate-50 p-2 rounded-lg border border-slate-200/80">
                        <span className="font-black text-slate-600 text-[11px] flex items-center gap-1">
                          <span>문항 배점</span>
                        </span>
                        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => handleStepQuestionPoints(idx, -0.5)}
                            className="w-5 h-5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 font-black text-[10px] flex items-center justify-center cursor-pointer shadow-2xs transition-colors"
                            title="-0.5점"
                          >
                            -
                          </button>
                          <div className="relative flex items-center">
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              max="100"
                              value={q.points !== undefined ? q.points : ''}
                              onChange={(e) => handleUpdateQuestionPoints(idx, parseFloat(e.target.value))}
                              className="w-14 px-1 py-0.5 text-center font-black text-xs bg-white border border-slate-300 rounded focus:border-violet-500 focus:outline-none"
                            />
                            <span className="ml-1 text-[10px] font-bold text-slate-500">점</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleStepQuestionPoints(idx, 0.5)}
                            className="w-5 h-5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 font-black text-[10px] flex items-center justify-center cursor-pointer shadow-2xs transition-colors"
                            title="+0.5점"
                          >
                            +
                          </button>
                          <div className="flex items-center gap-0.5 ml-1">
                            <button
                              type="button"
                              onClick={() => handleStepQuestionPoints(idx, 0.1)}
                              className="px-1.5 py-0.5 rounded bg-white hover:bg-violet-50 border border-violet-200 text-violet-700 font-black text-[9px] cursor-pointer shadow-2xs transition-colors"
                              title="+0.1점"
                            >
                              +0.1
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStepQuestionPoints(idx, -0.1)}
                              className="px-1.5 py-0.5 rounded bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 font-black text-[9px] cursor-pointer shadow-2xs transition-colors"
                              title="-0.1점"
                            >
                              -0.1
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* 문항 메타 및 액션 버튼들 (재추출, 원본 HTML, 이미지) */}
                      <div className="flex items-center justify-between text-[11px] text-slate-500 pt-0.5 border-t border-slate-100">
                        <div className="truncate flex items-center gap-1.5 min-w-0" title={q.name}>
                          {q.folder_name && (
                            <span className="px-1.5 py-0.2 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded text-[9px] font-bold shrink-0">
                              {q.folder_name}
                            </span>
                          )}
                          {extractSourceFileName(q) && (
                            <span className="px-1.5 py-0.2 bg-amber-50 text-amber-800 border border-amber-200 rounded text-[9px] font-bold shrink-0">
                              {extractSourceFileName(q)}
                            </span>
                          )}
                          {q.question_number && (
                            <span className="px-1 py-0.2 bg-violet-100 text-violet-800 rounded text-[9px] font-bold shrink-0">
                              {q.question_number}번
                            </span>
                          )}
                          <span className="truncate">{q.name}</span>
                        </div>

                        <div className="flex items-center gap-1 shrink-0 ml-1">
                          {/* 🌟 원본 HTML 보기 버튼 */}
                          {(q.solution_drive_id || q.drive_id) && (
                            <button
                              type="button"
                              onClick={() => setTeacherSolutionModalDriveId(q.solution_drive_id || q.drive_id)}
                              className="text-[10px] text-emerald-700 hover:text-emerald-900 flex items-center gap-0.5 font-bold px-1.5 py-0.5 rounded-md hover:bg-emerald-50 border border-emerald-200 transition-colors cursor-pointer"
                              title="원본 HTML 문제 및 해설을 열람하여 정답을 직접 대조합니다"
                            >
                              <FileText size={10} className="text-emerald-600" />
                              <span>원본 HTML</span>
                            </button>
                          )}

                          {/* 문항별 재추출 버튼 */}
                          <button
                            type="button"
                            onClick={() => handleReExtractSingleQuestion(idx)}
                            disabled={reExtractingIds.has(q.drive_id)}
                            className="text-[10px] text-indigo-600 hover:text-indigo-800 disabled:opacity-40 flex items-center gap-0.5 font-bold px-1.5 py-0.5 rounded-md hover:bg-indigo-50 border border-indigo-200 transition-colors cursor-pointer"
                            title="이 문항의 정답 및 이미지만 다시 추출합니다"
                          >
                            {reExtractingIds.has(q.drive_id) ? (
                              <Loader2 size={10} className="animate-spin text-indigo-600" />
                            ) : (
                              <RotateCw size={10} />
                            )}
                            <span>재추출</span>
                          </button>

                          {q.image_url ? (
                            <button
                              type="button"
                              onClick={() => setPreviewQuestion(q)}
                              className="text-[10px] text-violet-600 hover:underline flex items-center gap-0.5 font-bold"
                              title="문제 이미지 미리보기"
                            >
                              <Eye size={11} />
                              보기
                            </button>
                          ) : (
                            <span className="text-[9px] text-amber-600 bg-amber-50 px-1 py-0.2 rounded font-bold">
                              이미지없음
                            </span>
                          )}
                        </div>
                      </div>

                      {/* 🌟 소문항 목록 및 편집 UI */}
                      {q.sub_questions && q.sub_questions.length > 0 ? (
                        <div className="space-y-1.5 bg-violet-50/60 p-2.5 rounded-xl border border-violet-200/80">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-black text-violet-800 flex items-center gap-1">
                              <span>소문항 분할 입력 ({q.sub_questions.length}개)</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleAddSubQuestion(idx)}
                              className="text-[10px] font-bold text-violet-700 hover:text-violet-900 bg-white px-1.5 py-0.5 rounded border border-violet-200 flex items-center gap-0.5"
                            >
                              <Plus size={10} /> 추가
                            </button>
                          </div>

                          <div className="space-y-1">
                            {q.sub_questions.map((sq, subIdx) => {
                              const subKey = `sub_${idx}_${subIdx}`;
                              const isSubPadOpen = openMathKeypadKey === subKey;
                              return (
                                <div key={subIdx} className="space-y-1">
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      value={sq.label}
                                      onChange={e => handleUpdateSubQuestion(idx, subIdx, 'label', e.target.value)}
                                      placeholder="(1)"
                                      className="w-10 px-1.5 py-1 text-center font-black text-[11px] bg-white border border-slate-200 rounded focus:border-violet-500 focus:outline-none"
                                    />
                                    <input
                                      ref={el => {
                                        answerInputRefs.current[subKey] = el;
                                        if (isSubPadOpen) activeAnswerInputRef.current = el;
                                      }}
                                      type="text"
                                      value={sq.answer}
                                      onFocus={() => {
                                        if (openMathKeypadKey?.startsWith(`sub_${idx}_`)) {
                                          setOpenMathKeypadKey(subKey);
                                        }
                                        activeAnswerInputRef.current = answerInputRefs.current[subKey] || null;
                                      }}
                                      onChange={e => handleUpdateSubQuestion(idx, subIdx, 'answer', e.target.value)}
                                      placeholder="소문항 정답"
                                      className="flex-1 px-2 py-1 font-black text-[11px] bg-white border border-slate-200 rounded focus:border-violet-500 focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        activeAnswerInputRef.current = answerInputRefs.current[subKey] || null;
                                        setOpenMathKeypadKey(prev => (prev === subKey ? null : subKey));
                                      }}
                                      className={`p-1 rounded border transition-colors ${
                                        isSubPadOpen
                                          ? 'bg-indigo-600 text-white border-indigo-600'
                                          : 'bg-white text-indigo-600 border-slate-200 hover:bg-indigo-50'
                                      }`}
                                      title="수식 입력 패드 토글"
                                    >
                                      <Calculator size={11} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveSubQuestion(idx, subIdx)}
                                      className="p-1 text-slate-400 hover:text-rose-500 rounded"
                                      title="소문항 삭제"
                                    >
                                      <Trash2 size={11} />
                                    </button>
                                  </div>
                                  {!isSubPadOpen && sq.answer && /[\^_√/πθ∠△×÷±∞()\\]/.test(sq.answer) && (
                                    <MathFormulaPreview value={sq.answer} theme="light" />
                                  )}
                                  {isSubPadOpen && (
                                    <div className="mt-1">
                                      <MathKeypad
                                        value={sq.answer}
                                        onChange={nextVal => handleUpdateSubQuestion(idx, subIdx, 'answer', nextVal)}
                                        inputRef={activeAnswerInputRef}
                                        theme="light"
                                        compact
                                        grade={examGrade}
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                          <div className="text-[9px] text-slate-500 font-bold">
                            * 전체 일치 시 정답 인정 (오답 시 소문항별 결과 피드백)
                          </div>
                        </div>
                      ) : (
                        /* 소문항이 없는 단일 정답 입력란 */
                        <div>
                          {(() => {
                            const singleKey = `q_${idx}`;
                            const isSinglePadOpen = openMathKeypadKey === singleKey;
                            const hasMathChars = Boolean(
                              q.answer && q.question_type !== 'MULTIPLE' && /[\^_√/πθ∠△×÷±∞()\\]/.test(q.answer)
                            );
                            return (
                              <>
                                <div className="flex items-center justify-between mb-1 gap-1">
                                  <label className="text-[10px] font-bold text-slate-500">
                                    설정 정답 {isMultiple ? '(객관식 번호)' : '(채점 기준)'}
                                  </label>
                                  <div className="flex items-center gap-1.5">
                                    {!isMultiple && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          activeAnswerInputRef.current = answerInputRefs.current[singleKey] || null;
                                          setOpenMathKeypadKey(prev => (prev === singleKey ? null : singleKey));
                                        }}
                                        className={`text-[10px] px-1.5 py-0.5 rounded font-bold flex items-center gap-0.5 border transition-colors ${
                                          isSinglePadOpen
                                            ? 'bg-indigo-600 text-white border-indigo-600'
                                            : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                                        }`}
                                        title="추출된 정답 수식 확인 및 수식패드 수정"
                                      >
                                        <Calculator size={10} /> 수식패드
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleAddSubQuestion(idx)}
                                      className="text-[10px] text-violet-600 hover:text-violet-800 font-bold flex items-center gap-0.5"
                                    >
                                      <Plus size={10} /> 소문항 분할
                                    </button>
                                  </div>
                                </div>
                                {isMultiple ? (
                                  <div className="space-y-1">
                                    <div className="grid grid-cols-5 gap-1">
                                      {CIRCLED_NUMBERS.map((sym, cIdx) => {
                                        const numStr = String(cIdx + 1);
                                        const trimmedAns = String(q.answer || '').trim();
                                        const isActive = trimmedAns === numStr || trimmedAns === sym;
                                        return (
                                          <button
                                            key={numStr}
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleUpdateQuestionAnswer(idx, numStr);
                                            }}
                                            className={`py-1.5 rounded-lg font-black text-sm transition-all cursor-pointer border ${
                                              isActive
                                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                                : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/60'
                                            }`}
                                            title={`정답 ${sym} 선택`}
                                          >
                                            {sym}
                                          </button>
                                        );
                                      })}
                                    </div>
                                    {!/^[1-5①②③④⑤]$/.test(String(q.answer || '').trim()) && (
                                      <div className="text-[10px] text-amber-600 font-bold">
                                        * 정답 번호(①~⑤)를 선택해 주세요{q.answer ? ` (기존값: ${q.answer})` : ''}
                                      </div>
                                    )}
                                  </div>
                                ) : q.answer && q.answer.includes('\n') ? (
                                  <textarea
                                    ref={el => {
                                      answerInputRefs.current[singleKey] = el;
                                      if (isSinglePadOpen) activeAnswerInputRef.current = el;
                                    }}
                                    value={q.answer}
                                    onFocus={() => {
                                      activeAnswerInputRef.current = answerInputRefs.current[singleKey] || null;
                                    }}
                                    onChange={e => handleUpdateQuestionAnswer(idx, e.target.value)}
                                    rows={Math.min(3, q.answer.split('\n').length)}
                                    placeholder="정답 (줄바꿈 가능)"
                                    className={`w-full px-2.5 py-1.5 rounded-lg border focus:outline-none font-black text-xs resize-y ${
                                      q.question_type === 'DESCRIPTIVE' || q.is_descriptive
                                        ? 'border-amber-300 bg-amber-50/40 text-amber-900 focus:border-amber-500'
                                        : 'border-slate-200 text-slate-800 focus:border-violet-500'
                                    }`}
                                  />
                                ) : (
                                  <input
                                    ref={el => {
                                      answerInputRefs.current[singleKey] = el;
                                      if (isSinglePadOpen) activeAnswerInputRef.current = el;
                                    }}
                                    type="text"
                                    value={q.answer}
                                    onFocus={() => {
                                      activeAnswerInputRef.current = answerInputRefs.current[singleKey] || null;
                                    }}
                                    onChange={e => handleUpdateQuestionAnswer(idx, e.target.value)}
                                    placeholder="정답 (예: 5, 3/4, (x+2)(x-3))"
                                    className={`w-full px-2.5 py-1.5 rounded-lg border focus:outline-none font-black text-xs ${
                                      q.question_type === 'DESCRIPTIVE' || q.is_descriptive
                                        ? 'border-amber-300 bg-amber-50/40 text-amber-900 focus:border-amber-500'
                                        : 'border-slate-200 text-slate-800 focus:border-violet-500'
                                    }`}
                                  />
                                )}
                                {!isSinglePadOpen && hasMathChars && (
                                  <MathFormulaPreview value={q.answer} theme="light" className="mt-1.5" />
                                )}
                                {isSinglePadOpen && (
                                  <div className="mt-2">
                                    <MathKeypad
                                      value={q.answer}
                                      onChange={nextVal => handleUpdateQuestionAnswer(idx, nextVal)}
                                      inputRef={activeAnswerInputRef}
                                      theme="light"
                                      compact
                                      grade={examGrade}
                                    />
                                  </div>
                                )}
                              </>
                            );
                          })()}
                          <div className="mt-1 flex items-center justify-between gap-2 text-[9px] text-slate-400">
                            <div>
                              {q.question_type === 'DESCRIPTIVE' || q.is_descriptive ? (
                                <span className="text-amber-600 font-bold">
                                  ⏳ 학생 제출 시 [채점 대기] (종이 직접 제출 지원)
                                </span>
                              ) : (
                                <span>⚡ 학생 제출 시 자동 일치 채점됩니다.</span>
                              )}
                            </div>

                            {!isMultiple && !(q.sub_questions && q.sub_questions.length >= 2) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleConvertQuestionToMultiple(idx);
                                }}
                                className="px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-black text-[10px] flex items-center gap-0.5 shrink-0 cursor-pointer"
                                title="단답형 정답을 바탕으로 5지 선다형 보기를 생성합니다"
                              >
                                <Sparkles size={10} />
                                <span>객관식화</span>
                              </button>
                            )}
                          </div>

                          {/* ✨ 하이브리드 객관식화 보기 5개 편집기 */}
                          {Array.isArray(q.choices) && q.choices.length === 5 && (
                            <div className="mt-2 p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200/80 space-y-1.5" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-black text-indigo-800 flex items-center gap-1">
                                  <Sparkles size={10} />
                                  <span>주입된 5지 선지</span>
                                  {q.original_short_answer && (
                                    <span className="text-[9px] font-bold text-slate-500">(원래: {q.original_short_answer})</span>
                                  )}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleRevertMultipleToShort(idx)}
                                  className="text-[9px] font-bold text-slate-500 hover:text-rose-600 underline cursor-pointer"
                                >
                                  단답형 복구
                                </button>
                              </div>
                              <div className="space-y-1">
                                {q.choices.map((cText, cIdx) => {
                                  const numStr = String(cIdx + 1);
                                  const isAnsChoice = String(q.answer).trim() === numStr;
                                  return (
                                    <div key={cIdx} className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateQuestionAnswer(idx, numStr)}
                                        className={`w-5 h-5 rounded font-black text-[10px] shrink-0 cursor-pointer ${
                                          isAnsChoice
                                            ? 'bg-emerald-600 text-white'
                                            : 'bg-white border border-slate-200 text-slate-500 hover:border-indigo-400'
                                        }`}
                                        title="정답 번호로 지정"
                                      >
                                        {CIRCLED_NUMBERS[cIdx]}
                                      </button>
                                      <input
                                        type="text"
                                        value={cText}
                                        onChange={(e) => handleUpdateQuestionChoice(idx, cIdx, e.target.value)}
                                        placeholder={`보기 ${CIRCLED_NUMBERS[cIdx]}`}
                                        className={`flex-1 px-2 py-0.5 rounded border text-[11px] font-bold focus:outline-none ${
                                          isAnsChoice
                                            ? 'border-emerald-400 bg-emerald-50/50 text-emerald-950'
                                            : 'border-slate-200 bg-white text-slate-800'
                                        }`}
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                              {q.choices[Number(q.answer) - 1] && (
                                <div className="text-[10px] text-emerald-700 font-bold flex items-center gap-1 pt-0.5">
                                  <span>정답 미리보기:</span>
                                  <ChoiceTextRenderer text={q.choices[Number(q.answer) - 1]} />
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {q.raw_answer && q.raw_answer !== q.answer && (
                        <div className="text-[10px] text-slate-400 truncate" title={q.raw_answer}>
                          원본: {q.raw_answer}
                        </div>
                      )}
                    </div>
                  );
                })}
                </div>
              </div>
            )}
          </div>

          {/* STEP 3: 학생 배정 */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-black text-slate-800 text-base">
                <span className="w-6 h-6 rounded-full bg-violet-600 text-white flex items-center justify-center text-xs">3</span>
                <span>시험지 배정할 학생 선택</span>
                <span className="text-xs font-normal text-slate-400">
                  (배정된 학생의 TEST 메뉴에 나타납니다)
                </span>
              </div>

              {/* 학년 필터 & 전체 선택 */}
              <div className="flex items-center gap-2">
                <div className="flex items-center bg-slate-100 p-1 rounded-xl text-xs font-bold">
                  {['ALL', '고1', '고2', '고3', '중1', '중2', '중3'].map(g => (
                    <button
                      key={g}
                      onClick={() => setStudentGradeFilter(g)}
                      className={`px-2.5 py-1 rounded-lg transition-all ${
                        studentGradeFilter === g ? 'bg-white text-violet-700 shadow-xs' : 'text-slate-500'
                      }`}
                    >
                      {g === 'ALL' ? '전체' : g}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectAllFilteredStudents(filteredStudents)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-colors"
                >
                  현재 목록 전체 선택
                </button>
              </div>
            </div>

            {/* 학생 카드 그리드 */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 max-h-[300px] overflow-y-auto p-1 scrollbar-thin">
              {filteredStudents.map(st => {
                const isChecked = assignedStudentIds.includes(st.id);
                return (
                  <div
                    key={st.id}
                    onClick={() => toggleStudentAssign(st.id)}
                    className={`p-3 rounded-2xl border transition-all cursor-pointer select-none flex items-center justify-between ${
                      isChecked
                        ? 'bg-violet-50 border-violet-500 shadow-xs'
                        : 'bg-slate-50/60 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div>
                      <span className="text-[10px] font-black text-slate-400 block">{st.grade}</span>
                      <span className="text-sm font-black text-slate-800">{st.name}</span>
                    </div>

                    <div className={`w-5 h-5 rounded-md flex items-center justify-center ${isChecked ? 'bg-violet-600 text-white' : 'border border-slate-300 bg-white'}`}>
                      {isChecked && <Check size={14} strokeWidth={3} />}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="text-xs font-bold text-slate-500 text-right">
              총 <span className="text-violet-600 font-black">{assignedStudentIds.length}명</span>의 학생에게 배정됩니다.
            </div>
          </div>

          {/* 발행 버튼 */}
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setActiveTab('list')}
              className="px-6 py-3 rounded-xl border border-slate-200 hover:bg-slate-100 text-xs font-bold text-slate-600 transition-all"
            >
              취소
            </button>
            <button
              type="button"
              onClick={handleCreateExam}
              disabled={loading || selectedFiles.length === 0}
              className="px-8 py-3.5 bg-violet-600 hover:bg-violet-700 disabled:bg-slate-300 text-white rounded-xl text-sm font-black transition-all shadow-lg shadow-violet-200 flex items-center gap-2"
            >
              <Check size={18} strokeWidth={3} />
              시험지 발행 및 학생 배정 완료
            </button>
          </div>

        </div>
      )}

      {/* 4. 학생 배정 관리 모달 */}
      {assignModalExam && (() => {
        const isPersonalExam = isPersonalOnlyExam(assignModalExam);
        const isPersonalLocked = isPersonalExam && !allowMultiStudentOverride;
        const ownerName = assignModalExam.target_student_name || '해당 학생';

        return (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 space-y-5 shadow-2xl animate-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-lg font-black text-slate-800 flex items-center gap-2 flex-wrap">
                  {isPersonalExam && (
                    <span className="text-xs px-2 py-0.5 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 font-black inline-flex items-center gap-1">
                      <Lock size={11} />
                      {ownerName} 전용
                    </span>
                  )}
                  <span>'{assignModalExam.title}' 학생 배정 관리</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  시험을 치를 학생을 체크하거나 해제하세요.
                </p>
              </div>
              <button
                onClick={() => setAssignModalExam(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 font-bold"
              >
                ✕
              </button>
            </div>

            {isPersonalExam && (
              <div className={`p-3 rounded-2xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                isPersonalLocked
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-rose-50 border-rose-300 text-rose-950'
              }`}>
                <div className="flex items-start gap-2">
                  <Lock size={15} className={`${isPersonalLocked ? 'text-amber-600' : 'text-rose-600'} shrink-0 mt-0.5`} />
                  <div>
                    <p className="font-black">
                      {isPersonalLocked
                        ? `🔒 '${ownerName}' 1인 전용 보물회수/오답 시험지 보호 잠금 ON`
                        : `⚠️ 전용 보호 잠금이 일시 해제되었습니다`}
                    </p>
                    <p className="text-[11px] opacity-85 mt-0.5">
                      {isPersonalLocked
                        ? '다른 학생이 실수로 추가 배정되지 않도록 차단되어 있습니다. (이미 잘못 들어간 학생 해제는 바로 가능)'
                        : '예외적으로 다른 학생을 추가 배정할 수 있는 상태입니다.'}
                    </p>
                  </div>
                </div>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border border-amber-300/80 text-[11px] font-black cursor-pointer shrink-0 select-none shadow-2xs">
                  <input
                    type="checkbox"
                    checked={allowMultiStudentOverride}
                    onChange={(e) => setAllowMultiStudentOverride(e.target.checked)}
                    className="rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                  />
                  <span>전용 잠금 해제</span>
                </label>
              </div>
            )}

            <div className="flex items-center justify-between text-xs bg-slate-50 p-2.5 rounded-xl border border-slate-200">
              <span className="text-slate-500 font-bold">시험지 기본 설정:</span>
              <div className="flex items-center gap-2">
                <span className={`px-2 py-0.5 rounded text-[10px] font-black ${
                  assignModalExam.enable_lockdown ? 'bg-violet-100 text-violet-700' : 'bg-slate-200 text-slate-600'
                }`}>
                  🔒 잠금: {assignModalExam.enable_lockdown ? 'ON' : 'OFF'}
                </span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-black ${
                  assignModalExam.require_proof_image ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-600'
                }`}>
                  📷 인증샷: {assignModalExam.require_proof_image ? 'ON' : 'OFF'}
                </span>
                <button
                  type="button"
                  onClick={() => handleOpenDurationModal(assignModalExam)}
                  className="px-2 py-0.5 rounded text-[10px] font-black bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100 transition-all cursor-pointer flex items-center gap-1 shadow-2xs"
                  title="시험시간 변경 (클릭)"
                >
                  <Clock size={10} />
                  <span>시간: {assignModalExam.duration_min > 0 ? `${assignModalExam.duration_min}분` : '무제한'}</span>
                  <Edit2 size={9} />
                </button>
                <span className="text-[10px] text-slate-400 font-medium">
                  (배정 후 학생 옆 아이콘으로 개별 조절 가능)
                </span>
              </div>
            </div>

            {/* 🌟 학년 선택 탭 */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              <span className="text-[11px] font-black text-slate-500 shrink-0 mr-1">학년:</span>
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                {availableAssignGrades.map(g => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setAssignModalGradeFilter(g)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      assignModalGradeFilter === g
                        ? 'bg-violet-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                    }`}
                  >
                    {g === 'ALL' ? '전체' : g}
                  </button>
                ))}
              </div>
            </div>

            {/* 🌟 자유 검색창 & 빠른 조작 바 */}
            <div className="space-y-2">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 text-slate-400" size={15} />
                <input
                  type="text"
                  value={assignModalSearch}
                  onChange={e => setAssignModalSearch(e.target.value)}
                  placeholder="학생 이름 또는 학년 검색 (예: 김대현, 고1)..."
                  className="w-full pl-9 pr-9 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 placeholder-slate-400 focus:outline-none focus:border-violet-500 focus:bg-white transition-all"
                />
                {assignModalSearch && (
                  <button
                    type="button"
                    onClick={() => setAssignModalSearch('')}
                    className="absolute right-2.5 top-2.5 w-4 h-4 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-600 text-[10px] flex items-center justify-center font-bold"
                  >
                    ✕
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5">
                <div className="flex items-center gap-2">
                  <span>
                    선택: <strong className="text-violet-600 font-black">{modalAssignedIds.length}명</strong>
                  </span>
                  <span className="text-slate-300">|</span>
                  <span>
                    검색 결과: <strong className="text-slate-700 font-bold">{filteredModalStudents.length}명</strong>
                  </span>
                </div>

                <div className="flex items-center gap-2 font-bold">
                  {!isPersonalLocked && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const visibleIds = filteredModalStudents.map(st => st.id);
                          setModalAssignedIds(prev => Array.from(new Set([...prev, ...visibleIds])));
                        }}
                        className="text-violet-600 hover:text-violet-800 hover:underline cursor-pointer"
                      >
                        현재 목록 전체 선택
                      </button>
                      <span className="text-slate-300">·</span>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const visibleIdSet = new Set(filteredModalStudents.map(st => st.id));
                      setModalAssignedIds(prev => prev.filter(id => !visibleIdSet.has(id)));
                    }}
                    className="text-slate-500 hover:text-rose-600 hover:underline cursor-pointer"
                  >
                    현재 목록 선택 해제
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-[350px] overflow-y-auto p-1 scrollbar-thin">
              {filteredModalStudents.length === 0 ? (
                <div className="col-span-full py-8 text-center text-slate-400 text-xs font-bold space-y-1">
                  <div>검색 조건에 일치하는 학생이 없습니다.</div>
                  <button
                    type="button"
                    onClick={() => {
                      setAssignModalGradeFilter('ALL');
                      setAssignModalSearch('');
                    }}
                    className="text-violet-600 underline text-[11px]"
                  >
                    필터 초기화
                  </button>
                </div>
              ) : filteredModalStudents.map(st => {
                const isChecked = modalAssignedIds.includes(st.id);
                const isOwnerStudent = assignModalExam.target_student_id ? st.id === assignModalExam.target_student_id : false;
                const canToggleStudent = !isPersonalLocked || isOwnerStudent || isChecked;
                const stOverride = modalStudentOverrides[st.id] || {};
                const stLockdown = stOverride.enable_lockdown !== undefined ? stOverride.enable_lockdown : !!assignModalExam.enable_lockdown;
                const stProof = stOverride.require_proof_image !== undefined ? stOverride.require_proof_image : !!assignModalExam.require_proof_image;

                return (
                  <div
                    key={st.id}
                    onClick={() => {
                      if (!canToggleStudent) return;
                      setModalAssignedIds(prev =>
                        prev.includes(st.id) ? prev.filter(id => id !== st.id) : [...prev, st.id]
                      );
                    }}
                    title={!canToggleStudent ? `1인 전용 시험지입니다 ('전용 잠금 해제' 시에만 추가 가능)` : undefined}
                    className={`p-2.5 rounded-xl border transition-all flex items-center justify-between text-xs ${
                      !canToggleStudent
                        ? 'bg-slate-100/70 border-slate-200/70 opacity-50 cursor-not-allowed'
                        : isChecked
                        ? isPersonalLocked && !isOwnerStudent && assignModalExam.target_student_id
                          ? 'bg-rose-50/80 border-rose-400 font-bold shadow-2xs cursor-pointer'
                          : 'bg-violet-50/80 border-violet-500 font-bold shadow-2xs cursor-pointer'
                        : 'bg-slate-50 border-slate-200 hover:bg-slate-100 cursor-pointer'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <span className="text-[10px] text-slate-400 block">{st.grade}</span>
                      <span className="font-black text-slate-800 truncate block">{st.name}</span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 ml-1">
                      {isChecked && (
                        <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                          {/* 개별 잠금 토글 */}
                          <button
                            type="button"
                            onClick={() => {
                              setModalStudentOverrides(prev => {
                                const cur = prev[st.id] || {};
                                return {
                                  ...prev,
                                  [st.id]: { ...cur, enable_lockdown: !stLockdown },
                                };
                              });
                            }}
                            className={`p-1 rounded transition-colors ${
                              stLockdown ? 'bg-violet-600 text-white' : 'bg-slate-200 text-slate-400 hover:text-slate-700'
                            }`}
                            title={`이 학생 이탈 잠금: ${stLockdown ? 'ON' : 'OFF'} (클릭 시 변경)`}
                          >
                            <Lock size={11} />
                          </button>

                          {/* 개별 인증샷 토글 */}
                          <button
                            type="button"
                            onClick={() => {
                              setModalStudentOverrides(prev => {
                                const cur = prev[st.id] || {};
                                return {
                                  ...prev,
                                  [st.id]: { ...cur, require_proof_image: !stProof },
                                };
                              });
                            }}
                            className={`p-1 rounded transition-colors ${
                              stProof ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-200 text-slate-400 hover:text-slate-700'
                            }`}
                            title={`이 학생 풀이 인증샷: ${stProof ? 'ON' : 'OFF'} (클릭 시 변경)`}
                          >
                            <Camera size={11} />
                          </button>
                        </div>
                      )}

                      <div className={`w-4 h-4 rounded flex items-center justify-center ${isChecked ? 'bg-violet-600 text-white' : 'border border-slate-300 bg-white'}`}>
                        {isChecked && <Check size={12} strokeWidth={3} />}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-slate-100">
              <span className="text-xs font-bold text-slate-500">
                선택됨: <strong className="text-violet-600 font-black">{modalAssignedIds.length}명</strong>
              </span>
              <div className="flex gap-2">
                <button
                  onClick={() => setAssignModalExam(null)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
                >
                  닫기
                </button>
                <button
                  onClick={handleSaveAssignment}
                  disabled={modalSaving}
                  className="px-5 py-2 text-xs font-black text-white bg-violet-600 hover:bg-violet-700 rounded-xl transition-all shadow-md shadow-violet-200 flex items-center gap-1.5"
                >
                  {modalSaving && <Loader2 size={14} className="animate-spin" />}
                  배정 저장
                </button>
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* 5. 응시 결과 현황 모달 */}
      {resultsModalExam && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 space-y-6 shadow-2xl animate-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-lg font-black text-slate-800">
                  '{resultsModalExam.title}' 학생 응시 현황
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  총 {resultsModalExam.assigned_student_ids?.length || 0}명 배정 • 제출 완료 {examSubmissions.length}명
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBatchGradingExam(resultsModalExam);
                    setBatchGradingInitialStudentId(undefined);
                  }}
                  className="px-3 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-sm cursor-pointer active:scale-95"
                  title="종이 시험지를 걷어 선생님이 일괄로 빠르게 O/X 채점"
                >
                  <CheckSquare size={14} />
                  <span>선생 일괄 채점</span>
                </button>
                {selectedResultStudentIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const batchTargets: ExamResetTarget[] = [];
                      selectedResultStudentIds.forEach((sid) => {
                        const st = students.find((s) => s.id === sid);
                        const sub = examSubmissions.find((s) => s.student_id === sid);
                        if (st && sub && resultsModalExam) {
                          batchTargets.push({ exam: resultsModalExam, student: st, submission: sub });
                        }
                      });
                      if (batchTargets.length > 0) {
                        setResetModalTargets(batchTargets);
                      }
                    }}
                    className="px-3 py-1.5 bg-rose-500 hover:bg-rose-600 text-white text-xs font-black rounded-xl transition-all flex items-center gap-1.5 shadow-sm cursor-pointer active:scale-95"
                    title="체크한 학생들의 이 시험지 제출 기록을 일괄 초기화합니다"
                  >
                    <RotateCcw size={13} />
                    <span>선택 학생 일괄 초기화 ({selectedResultStudentIds.size})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPrintModalExam(resultsModalExam)}
                  className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 border border-emerald-200 cursor-pointer"
                  title="이 시험지 인쇄 및 출력 미리보기"
                >
                  <Printer size={14} />
                  <span>시험지 인쇄</span>
                </button>
                <button
                  type="button"
                  onClick={() => resultsModalExam && handleDownloadExamPdf(resultsModalExam)}
                  disabled={!!pdfProgress}
                  className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 disabled:bg-blue-50/50 text-blue-700 disabled:text-blue-400 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 border border-blue-200 cursor-pointer"
                  title="이 시험지를 내 컴퓨터에 PDF 파일로 직접 다운로드 (프린터 미사용)"
                >
                  <Download size={14} />
                  <span>PDF 저장</span>
                </button>
                <button
                  onClick={() => setResultsModalExam(null)}
                  className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 font-bold"
                >
                  ✕
                </button>
              </div>
            </div>

            {loadingResults ? (
              <div className="py-16 text-center space-y-3">
                <Loader2 size={32} className="animate-spin text-violet-600 mx-auto" />
                <p className="text-xs text-slate-400 font-bold">응시 데이터를 불러오는 중...</p>
              </div>
            ) : (
              <div className="overflow-y-auto max-h-[400px] border border-slate-200 rounded-2xl scrollbar-thin">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold sticky top-0 z-10">
                    <tr>
                      <th className="p-3 w-8 text-center">
                        {(() => {
                          const submittedIds = (resultsModalExam.assigned_student_ids || []).filter((sid) =>
                            examSubmissions.some((s) => s.student_id === sid)
                          );
                          const allChecked =
                            submittedIds.length > 0 &&
                            submittedIds.every((sid) => selectedResultStudentIds.has(sid));
                          return (
                            <input
                              type="checkbox"
                              checked={allChecked}
                              disabled={submittedIds.length === 0}
                              onChange={() => {
                                if (allChecked) {
                                  setSelectedResultStudentIds(new Set());
                                } else {
                                  setSelectedResultStudentIds(new Set(submittedIds));
                                }
                              }}
                              className="w-3.5 h-3.5 accent-rose-600 rounded cursor-pointer disabled:opacity-40"
                              title="제출 완료된 학생 전체 선택 (일괄 초기화용)"
                            />
                          );
                        })()}
                      </th>
                      <th className="p-3">학생</th>
                      <th className="p-3">학년</th>
                      <th className="p-3">상태</th>
                      <th className="p-3">점수</th>
                      <th className="p-3">맞힌 개수</th>
                      <th className="p-3">제출 시각</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(resultsModalExam.assigned_student_ids || []).map(studentId => {
                      const st = students.find(s => s.id === studentId);
                      const sub = examSubmissions.find(s => s.student_id === studentId);
                      const tempProg = tempProgressMap[studentId];
                      const rowResetArchive = examResetArchives.find(
                        (a) => a.student_id === studentId && a.exam_id === resultsModalExam.id
                      );
                      const rowResetHistList = Array.isArray(rowResetArchive?.round_history)
                        ? rowResetArchive.round_history
                        : [];
                      const rowResetCount = rowResetHistList.length;
                      const latestRowReset = rowResetCount > 0 ? rowResetHistList[rowResetCount - 1] : null;
                      const isRowChecked = selectedResultStudentIds.has(studentId);
                      return (
                        <tr key={studentId} className="hover:bg-slate-50/80">
                          <td className="p-3 text-center">
                            {sub ? (
                              <input
                                type="checkbox"
                                checked={isRowChecked}
                                onChange={() => {
                                  setSelectedResultStudentIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(studentId)) next.delete(studentId);
                                    else next.add(studentId);
                                    return next;
                                  });
                                }}
                                className="w-3.5 h-3.5 accent-rose-600 rounded cursor-pointer"
                              />
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                          <td className="p-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                type="button"
                                onClick={() => {
                                  if (st) setPerfModalStudent(st);
                                }}
                                className="font-bold text-slate-800 hover:text-indigo-600 hover:underline cursor-pointer flex items-center gap-1 group/name"
                                title="학생 누적 시험 성적 리포트 및 추이 열기"
                              >
                                <span>{st?.name || '미등록 학생'}</span>
                                <BarChart3 size={11} className="text-slate-400 group-hover/name:text-indigo-600 transition-colors" />
                              </button>
                              <div className="flex items-center gap-1.5 ml-1 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBatchGradingExam(resultsModalExam);
                                    setBatchGradingInitialStudentId(studentId);
                                  }}
                                  className="px-2.5 py-1 bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 rounded-lg text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
                                  title="이 학생의 종이 시험지 결과를 선생님이 O/X로 바로 입력 및 채점"
                                >
                                  <CheckSquare size={12} />
                                  <span>선생 채점</span>
                                </button>
                                {!sub && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (st && resultsModalExam) {
                                        setLiveMonitoringStudent({ student: st, progress: tempProg });
                                      }
                                    }}
                                    className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
                                    title="현재 이 학생의 실시간 풀이 답안, O/X 가채점 현황 및 선생님 수동 입력"
                                  >
                                    <Eye size={12} />
                                    <span>현재상황 확인</span>
                                  </button>
                                )}
                                {!sub && rowResetCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenStudentDetail(st, null)}
                                    className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
                                    title="초기화 전 응시 기록 및 틀린 문항 번호 상세 보기"
                                  >
                                    <History size={12} />
                                    <span>이력 보기 ({rowResetCount})</span>
                                  </button>
                                )}
                                {sub && (
                                  <>
                                    <button
                                      onClick={() => handleOpenStudentDetail(st, sub)}
                                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
                                      title="문항별 맞음/틀림/모름 및 풀이 소요시간 상세 보기"
                                    >
                                      <Search size={12} />
                                      <span>상세보기</span>
                                    </button>
                                    <button
                                      onClick={() => handleCreateWrongExam(st, sub)}
                                      disabled={creatingWrongExamModal}
                                      className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold transition-colors flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                                      title="학생이 틀린 문제만 모아 오답 시험지 생성 및 배정"
                                    >
                                      <RotateCcw size={12} className={creatingWrongExamModal ? 'animate-spin' : ''} />
                                      <span>{creatingWrongExamModal ? '생성 중...' : '오답 처리'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (st && resultsModalExam) {
                                          setResetModalTargets([{ exam: resultsModalExam, student: st, submission: sub }]);
                                        }
                                      }}
                                      className="px-2.5 py-1 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-lg text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
                                      title="이 학생의 제출 기록만 초기화하여 다시 풀 수 있게 합니다"
                                    >
                                      <RotateCcw size={12} />
                                      <span>초기화</span>
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="p-3 text-slate-500">{st?.grade || '-'}</td>
                          <td className="p-3">
                            {sub ? (
                              <div className="flex flex-col gap-0.5">
                                <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded text-[11px] font-bold w-fit">
                                  제출 완료
                                </span>
                                {rowResetCount > 0 && (
                                  <span className="text-[10px] font-bold text-indigo-600">
                                    이전 이력 {rowResetCount}회
                                  </span>
                                )}
                              </div>
                            ) : tempProg && tempProg.answered_count && tempProg.answered_count > 0 ? (
                              <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded text-[11px] font-bold">
                                풀이 중 ({tempProg.answered_count}/{resultsModalExam.questions.length})
                              </span>
                            ) : rowResetCount > 0 && latestRowReset ? (
                              <div className="flex flex-col gap-0.5">
                                <span className="px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 rounded text-[11px] font-bold w-fit">
                                  재응시 대기
                                </span>
                                <span className="text-[10px] font-bold text-indigo-600">
                                  직전 {latestRowReset.score}점 ({rowResetCount}회 이력)
                                </span>
                              </div>
                            ) : (
                              <span className="px-2 py-0.5 bg-slate-100 text-slate-500 rounded text-[11px] font-bold">
                                미제출
                              </span>
                            )}
                          </td>
                          <td className="p-3 font-black text-slate-700">
                            {sub ? `${sub.score}점` : '-'}
                          </td>
                          <td className="p-3 text-slate-600">
                            {sub ? (
                              (() => {
                                const rowInstSummary = resultsModalExam
                                  ? getInstallmentSubmissionSummary(resultsModalExam, sub)
                                  : null;
                                return (
                                  <div className="flex flex-col">
                                    <span>{sub.correct_count} / {sub.total_questions}개</span>
                                    {rowInstSummary && (
                                      <span className="text-[10px] font-bold text-violet-600">
                                        할부 {rowInstSummary.progress.completedCourseRounds}/{rowInstSummary.progress.totalCourseRounds}바퀴
                                        {rowInstSummary.latestCoords ? ` (세트${rowInstSummary.latestCoords.setIndex + 1}·${rowInstSummary.latestCoords.setRound}바퀴)` : ''}
                                      </span>
                                    )}
                                  </div>
                                );
                              })()
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="p-3 text-[11px] text-slate-400">
                            {sub ? new Date(sub.submitted_at).toLocaleString() : '-'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setResultsModalExam(null)}
                className="px-5 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🌟 4-9. 실시간 풀이 모니터링 & 수동 입력 모달 */}
      <LiveExamMonitoringModal
        isOpen={!!liveMonitoringStudent}
        onClose={() => setLiveMonitoringStudent(null)}
        exam={resultsModalExam}
        student={liveMonitoringStudent?.student || null}
        initialProgress={liveMonitoringStudent?.progress || null}
        onSuccessSubmit={() => {
          if (resultsModalExam) {
            handleOpenResultsModal(resultsModalExam);
          }
          if (selectedStudentFilterId !== 'ALL') {
            fetchStudentTempProgress(selectedStudentFilterId);
            handleRefreshStudentData(selectedStudentFilterId, true);
          }
        }}
      />

      {/* 🌟 5-0. 선생 일괄 채점 모달 */}
      <TeacherBatchGradingModal
        isOpen={!!batchGradingExam}
        onClose={() => setBatchGradingExam(null)}
        exam={batchGradingExam}
        students={students}
        submissions={examSubmissions}
        initialStudentId={batchGradingInitialStudentId}
        onSubmissionUpdated={(updatedSub) => {
          setExamSubmissions(prev => {
            const next = [...prev];
            const idx = next.findIndex(s => s.student_id === updatedSub.student_id && s.exam_id === updatedSub.exam_id);
            if (idx !== -1) {
              next[idx] = updatedSub;
            } else {
              next.push(updatedSub);
            }
            return next;
          });
        }}
      />

      {/* 5-1. 보물회수 회차별 오답 극복 & 타임어택 상세 리포트 모달 */}
      {detailStudent && (
        <TreasureDetailModal
          student={detailStudent.student}
          initialExam={detailStudent.exam || resultsModalExam!}
          initialSubmission={detailStudent.submission}
          allExams={exams}
          allSubmissions={allSubmissions}
          resetArchives={detailStudent.resetArchives}
          onClose={() => setDetailStudent(null)}
          onCreateWrongExam={(st, sub, ex, opts) =>
            handleCreateWrongExam(st, sub, ex || detailStudent.exam || resultsModalExam || undefined, opts)
          }
          generationTemplates={treasureTemplates}
          isCreatingWrongExam={creatingWrongExamModal}
          onOverrideGrade={async (sId, eId, qId, nextIsCorrect, coords) => {
            return await handleOverrideQuestionGrade(qId, !nextIsCorrect, sId, eId, coords);
          }}
          onOpenSolutionModal={(driveId) => setTeacherSolutionModalDriveId(driveId)}
          onPreviewQuestion={(q) => setPreviewQuestion(q)}
        />
      )}

      {/* 5-1-1. 시험지 초기화(다시 풀기) 확인 모달 (단건 선택 바퀴 & 일괄 초기화 지원) */}
      <ExamResetModal
        isOpen={resetModalTargets.length > 0}
        targets={resetModalTargets}
        onClose={() => setResetModalTargets([])}
        onSuccess={handleExamResetSuccess}
      />

      {/* 5-2. 선생님용 해설 iframe 모달 */}
      {teacherSolutionModalDriveId && (
        <div className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen size={18} className="text-violet-600" />
                <h3 className="text-base font-black text-slate-800">문제 정답 및 상세 해설</h3>
              </div>
              <button
                onClick={() => setTeacherSolutionModalDriveId(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 font-bold"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 bg-white p-2">
              <iframe
                src={`/api/drive/library/file?fileId=${encodeURIComponent(teacherSolutionModalDriveId)}&type=html&raw=true`}
                className="w-full h-full border-0 rounded-2xl"
                title="문제 해설"
              />
            </div>
          </div>
        </div>
      )}

      {/* 6. 문제 이미지 미리보기 모달 */}
      {previewQuestion && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 space-y-4 shadow-2xl animate-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h4 className="font-black text-slate-800 text-base">{previewQuestion.name}</h4>
                <p className="text-xs text-slate-400">추출된 정답: <strong className="text-violet-600">{previewQuestion.answer}</strong></p>
              </div>
              <button
                onClick={() => setPreviewQuestion(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 font-bold"
              >
                ✕
              </button>
            </div>

            <div className="max-h-[60vh] overflow-y-auto flex items-center justify-center bg-slate-100 rounded-2xl p-4">
              {previewQuestion.image_url ? (
                <img
                  src={previewQuestion.image_url}
                  alt={previewQuestion.name}
                  className="max-w-full max-h-[55vh] object-contain rounded-xl shadow-md"
                />
              ) : (
                <div className="text-slate-400 text-xs font-bold">이미지가 없습니다.</div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => setPreviewQuestion(null)}
                className="px-5 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 7. 👯 맞춤 오답 시험지 생성 모달 (쌍둥이 변형 vs 원본 선택) */}
      {wrongExamModal && (
        <div className="fixed inset-0 z-[75] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 space-y-5 shadow-2xl animate-in zoom-in-95 max-h-[90vh] flex flex-col">
            {/* 헤더 */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 bg-rose-100 text-rose-700 font-black rounded-lg text-xs">
                    오답 클리닉
                  </span>
                  <h3 className="text-lg font-black text-slate-800">
                    맞춤 오답 시험지 생성 & 배정
                  </h3>
                </div>
                <p className="text-xs text-slate-500">
                  대상 학생: <strong className="text-slate-700 font-bold">{wrongExamModal.student.name}</strong> ({wrongExamModal.student.grade}) • 
                  원본 시험: <strong className="text-slate-700 font-bold">{wrongExamModal.exam.title}</strong>
                </p>
              </div>
              <button
                onClick={() => setWrongExamModal(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 font-bold"
              >
                ✕
              </button>
            </div>

            {/* 본문 스크롤 영역 */}
            <div className="flex-1 overflow-y-auto space-y-4 pr-1">
              {/* 1. 시험지 출제 방식 선택 라디오 카드 */}
              <div className="space-y-2">
                <label className="text-xs font-black text-slate-700 block">
                  출제 방식 선택
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* 옵션 1: 쌍둥이 변형 문제 */}
                  <div
                    onClick={() => setWrongExamMode('twin')}
                    className={`p-4 rounded-2xl border-2 cursor-pointer transition-all space-y-1.5 select-none ${
                      wrongExamMode === 'twin'
                        ? 'border-purple-600 bg-purple-50/60 shadow-sm shadow-purple-200'
                        : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-base">👯</span>
                        <strong className="text-xs font-black text-purple-950">
                          쌍둥이(변형) 문제로 출제
                        </strong>
                      </div>
                      <span className="px-2 py-0.5 bg-purple-600 text-white rounded text-[10px] font-black">
                        추천
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      학생이 답과 풀이를 단순 암기하는 것을 방지하고, 개념 이해를 확인하도록 <strong>숫자/조건이 변형된 쌍둥이 문제</strong>로 교체 출제합니다.
                    </p>
                    <div className="text-[10px] text-purple-700 font-bold pt-0.5">
                      ✨ 이전 풀이 이력 확인 후 다음 회차 쌍둥이 자동 승급
                    </div>
                  </div>

                  {/* 옵션 2: 원본 문제 그대로 */}
                  <div
                    onClick={() => setWrongExamMode('original')}
                    className={`p-4 rounded-2xl border-2 cursor-pointer transition-all space-y-1.5 select-none ${
                      wrongExamMode === 'original'
                        ? 'border-indigo-600 bg-indigo-50/60 shadow-sm shadow-indigo-200'
                        : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-base">📄</span>
                      <strong className="text-xs font-black text-slate-800">
                        원본 문제 그대로 출제
                      </strong>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      학생이 시험에서 틀렸던 원래 문제 그대로 다시 복습 시험지를 생성하여 배정합니다.
                    </p>
                  </div>
                </div>
              </div>

              {/* 🌟 1-1. 쌍둥이 출제 세부 전략 선택 (쌍둥이 모드일 때만) */}
              {wrongExamMode === 'twin' && (
                <div className="bg-purple-50/50 border border-purple-200/80 rounded-2xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-purple-900 flex items-center gap-1.5">
                      <span>🎯</span> 쌍둥이 문제 선택 전략
                    </span>
                    <span className="text-[11px] text-purple-600 font-medium">
                      틀린 문제에 배정될 쌍둥이 기준 설정
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {/* 전략 1: 안 풀어본 쌍둥이 우선 */}
                    <div
                      onClick={() => setTwinStrategy('unsolved')}
                      className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all select-none ${
                        twinStrategy === 'unsolved'
                          ? 'border-purple-600 bg-white shadow-xs ring-1 ring-purple-500'
                          : 'border-purple-200/70 bg-white/70 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-black text-purple-950 flex items-center gap-1">
                          <span>🎯</span> 미응시 우선
                        </span>
                        {twinStrategy === 'unsolved' && <Check size={14} className="text-purple-600" />}
                      </div>
                      <p className="text-[10px] text-slate-600 leading-tight">
                        학생이 이전에 안 풀어본 다음 회차 쌍둥이(1차→2차...)로 자동 승급 배정
                      </p>
                    </div>

                    {/* 전략 2: 특정 회차 일괄 지정 */}
                    <div
                      onClick={() => setTwinStrategy('specific_round')}
                      className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all select-none ${
                        twinStrategy === 'specific_round'
                          ? 'border-purple-600 bg-white shadow-xs ring-1 ring-purple-500'
                          : 'border-purple-200/70 bg-white/70 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-black text-purple-950 flex items-center gap-1">
                          <span>🔢</span> 특정 회차 지정
                        </span>
                        {twinStrategy === 'specific_round' && <Check size={14} className="text-purple-600" />}
                      </div>
                      <p className="text-[10px] text-slate-600 leading-tight">
                        원하는 회차(1차, 2차, 또는 랜덤 믹스)를 골라 일괄 출제
                      </p>
                    </div>

                    {/* 전략 3: 오답률 높은 쌍둥이 우선 */}
                    <div
                      onClick={() => setTwinStrategy('lowest_accuracy')}
                      className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all select-none ${
                        twinStrategy === 'lowest_accuracy'
                          ? 'border-purple-600 bg-white shadow-xs ring-1 ring-purple-500'
                          : 'border-purple-200/70 bg-white/70 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-black text-purple-950 flex items-center gap-1">
                          <span>📉</span> 고난도 우선
                        </span>
                        {twinStrategy === 'lowest_accuracy' && <Check size={14} className="text-purple-600" />}
                      </div>
                      <p className="text-[10px] text-slate-600 leading-tight">
                        전체 학생 제출 이력 기반, 정답률이 가장 낮았던 고난도 쌍둥이 우선 배정
                      </p>
                    </div>
                  </div>

                  {/* 특정 회차 지정 시 세부 선택 칩 */}
                  {twinStrategy === 'specific_round' && (
                    <div className="bg-white/90 border border-purple-200 rounded-xl p-2.5 flex items-center gap-2 flex-wrap text-xs">
                      <span className="text-[11px] font-bold text-purple-900 shrink-0">출제 회차 선택:</span>
                      {['1차', '2차', '3차', 'random'].map(r => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setSelectedSpecificRound(r)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                            selectedSpecificRound === r
                              ? 'bg-purple-600 text-white shadow-xs'
                              : 'bg-purple-50 text-purple-700 hover:bg-purple-100'
                          }`}
                        >
                          {r === 'random' ? '🎲 랜덤 믹스' : `${r} 쌍둥이`}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 🌟 1-2. 시험 제한 시간 및 리마인드 팝업 설정 카드 */}
              {(() => {
                const totalWrongCnt = Math.max(1, wrongExamModal.wrongQuestions.length);
                const baseMin = wrongExamDurationMode === 'unlimited' ? 0 : Math.max(1, wrongExamCustomMinutes);
                const perQMin = baseMin > 0 ? +(baseMin / totalWrongCnt).toFixed(1) : 0;
                const updateBaseMinutes = (nextMin: number) => {
                  const clamped = Math.max(1, Math.min(300, nextMin));
                  setWrongExamCustomMinutes(clamped);
                  if (treasureEnabled && !installmentEnabled && treasureTimeMode === 'manual') {
                    setTreasureManualDurations(prev => {
                      const next = [...prev];
                      next[0] = clamped;
                      return next;
                    });
                  }
                };

                return (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  {/* 제한 시간 설정 */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-bold text-slate-700 flex items-center gap-1">
                        <Clock size={14} className="text-slate-500" />
                        {!treasureEnabled
                          ? '시험 제한 시간'
                          : installmentEnabled
                          ? `전체 ${totalWrongCnt}문항 기준 시간 (할부 1바퀴 산출용)`
                          : '1회차 기준 제한 시간'}
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        권장: {Math.max(10, totalWrongCnt * 3)}분
                      </span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-2xl border border-slate-200">
                        <button
                          type="button"
                          onClick={() => setWrongExamDurationMode('custom')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            wrongExamDurationMode !== 'unlimited'
                              ? 'bg-white text-purple-700 shadow-xs font-black'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          ⏱️ 제한시간 설정
                        </button>
                        <button
                          type="button"
                          onClick={() => setWrongExamDurationMode('unlimited')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            wrongExamDurationMode === 'unlimited'
                              ? 'bg-emerald-600 text-white shadow-xs font-black'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          ♾️ 시간제한 없음 (자율)
                        </button>
                      </div>

                      {wrongExamDurationMode !== 'unlimited' && (
                        <div className="flex items-center bg-white border border-slate-300 rounded-xl overflow-hidden shadow-2xs">
                          <button
                            type="button"
                            onClick={() => updateBaseMinutes(Math.max(5, wrongExamCustomMinutes - 5))}
                            className="px-2.5 py-1.5 text-xs font-black text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            -5분
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={300}
                            value={wrongExamCustomMinutes}
                            onChange={e => updateBaseMinutes(parseInt(e.target.value, 10) || 1)}
                            className="w-14 text-center text-xs font-black text-slate-800 border-x border-slate-200 py-1 focus:outline-none focus:bg-purple-50/50"
                          />
                          <span className="text-[10px] font-bold text-slate-400 px-1">분</span>
                          <button
                            type="button"
                            onClick={() => updateBaseMinutes(wrongExamCustomMinutes + 5)}
                            className="px-2.5 py-1.5 text-xs font-black text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            +5분
                          </button>
                        </div>
                      )}
                    </div>

                    {wrongExamDurationMode !== 'unlimited' && treasureEnabled && (
                      <div className="flex items-center gap-1 flex-wrap pt-0.5">
                        <span className="text-[10px] font-bold text-slate-500 mr-0.5">문항당 빠른 설정:</span>
                        {[2, 3, 4, 5].map(perM => {
                          const targetTotal = totalWrongCnt * perM;
                          return (
                            <button
                              key={perM}
                              type="button"
                              onClick={() => updateBaseMinutes(targetTotal)}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors cursor-pointer ${
                                wrongExamCustomMinutes === targetTotal
                                  ? 'bg-purple-600 text-white border-purple-600'
                                  : 'bg-white text-slate-600 border-slate-200 hover:border-purple-300 hover:text-purple-700'
                              }`}
                            >
                              {perM}분/문항 ({targetTotal}분)
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* 학생 접속 리마인드 팝업 알림 토글 */}
                  <div className="space-y-1.5 sm:border-l sm:border-slate-200 sm:pl-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-700 flex items-center gap-1">
                        <Bell size={14} className={wrongExamRemindPopup ? 'text-purple-600' : 'text-slate-400'} />
                        미완료 알림 팝업
                      </span>
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        wrongExamRemindPopup ? 'bg-purple-100 text-purple-700' : 'bg-slate-200 text-slate-500'
                      }`}>
                        {wrongExamRemindPopup ? '알림 ON' : '알림 OFF'}
                      </span>
                    </div>

                    <label className="flex items-start gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={wrongExamRemindPopup}
                        onChange={e => setWrongExamRemindPopup(e.target.checked)}
                        className="mt-0.5 rounded text-purple-600 focus:ring-purple-500 w-4 h-4 cursor-pointer"
                      />
                      <span className="text-[11px] text-slate-600 leading-tight">
                        학생 접속 시 <strong>"미완료 오답 시험 리마인드 팝업"</strong> 자동 노출
                      </span>
                    </label>
                  </div>
                </div>

                {/* 💡 상단 시간과 보물회수(일괄/할부) 연결 구조 안내 바 */}
                {treasureEnabled && (
                  <div className={`rounded-xl px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 border ${
                    baseMin === 0
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : installmentEnabled
                      ? 'bg-amber-50 border-amber-200 text-amber-950'
                      : 'bg-purple-50/70 border-purple-200 text-purple-950'
                  }`}>
                    {baseMin === 0 ? (
                      <span className="font-bold">
                        ♾️ 현재 <strong>시간제한 없음(자율 학습)</strong> 모드입니다. 모든 회차·세트가 타이머 없이 진행됩니다.
                      </span>
                    ) : installmentEnabled ? (
                      <>
                        <span>
                          💡 <strong>할부 시간 기준:</strong> 전체 <strong>{baseMin}분 ÷ {totalWrongCnt}문항 = 문항당 약 {perQMin}분</strong> 비율로 각 세트 <strong>1바퀴 시간</strong>이 자동 산출됩니다.
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-white border border-amber-300 font-black text-amber-900 text-[10.5px] shrink-0">
                          총 {installmentPreview.totalCourseRounds}바퀴 · 완주 누적 약 {installmentPreview.totalCourseMinutes}분
                        </span>
                      </>
                    ) : (
                      <span>
                        💡 <strong>일괄 시간 기준:</strong> 1회차 <strong>{baseMin}분</strong> (문항당 약 {perQMin}분)에서 시작해 {treasureRounds}회차까지 타임어택이 적용됩니다.
                      </span>
                    )}
                  </div>
                )}
              </div>
                );
              })()}

              {/* 🌟 1-3. 💎 보물회수 (반복 훈련 & 타임어택 & 믹싱) 특화 설정 */}
              <div className="bg-gradient-to-br from-amber-50 via-yellow-50/40 to-amber-100/50 border-2 border-amber-300 rounded-2xl p-4 space-y-4 shadow-sm">
                <div className="flex items-center justify-between border-b border-amber-200/80 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-amber-500 text-slate-950 font-black flex items-center justify-center text-sm shadow-xs">
                      💎
                    </span>
                    <div>
                      <h4 className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                        <span>보물회수 반복 & 타임어택 시스템</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 font-extrabold border border-amber-300">
                          신규
                        </span>
                      </h4>
                      <p className="text-[11px] text-amber-800/80 font-medium">
                        오답을 자신의 것으로 완벽 정복할 때까지 N회차 반복 + 타임어택 단축 훈련
                      </p>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={treasureEnabled}
                      onChange={e => setTreasureEnabled(e.target.checked)}
                      className="w-4 h-4 text-amber-600 rounded border-amber-300 focus:ring-amber-500 cursor-pointer"
                    />
                    <span className={`text-xs font-black ${treasureEnabled ? 'text-amber-950' : 'text-slate-400'}`}>
                      {treasureEnabled ? '보물회수 모드 ON' : '보물회수 OFF'}
                    </span>
                  </label>
                </div>

                {treasureEnabled && (
                  <div className="space-y-3.5 animate-in fade-in duration-200">
                    {/* 1. 템플릿(Preset) 선택 및 저장 바 */}
                    <div className="bg-white/90 p-3 rounded-xl border border-amber-200 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                      <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                        <span className="text-xs font-bold text-amber-900 shrink-0">📌 템플릿:</span>
                        <select
                          value={selectedTemplateId}
                          onChange={e => {
                            const found = treasureTemplates.find(t => t.id === e.target.value);
                            if (found) applyTreasureTemplate(found);
                          }}
                          className="flex-1 px-3 py-1.5 rounded-lg border border-amber-200 text-xs font-bold text-slate-800 bg-white focus:outline-none focus:border-amber-500"
                        >
                          {treasureTemplates.map(tpl => (
                            <option key={tpl.id} value={tpl.id}>
                              {tpl.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setShowSaveTemplateModal(true)}
                          className="px-2.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-[11px] font-black transition-all shadow-xs cursor-pointer"
                        >
                          + 새 템플릿 저장
                        </button>
                        {treasureTemplates.find(t => t.id === selectedTemplateId)?.is_custom && (
                          <button
                            type="button"
                            onClick={() => deleteTreasureTemplate(selectedTemplateId)}
                            className="px-2 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-lg text-[11px] font-bold transition-all cursor-pointer"
                            title="현재 선택된 커스텀 템플릿 삭제"
                          >
                            삭제
                          </button>
                        )}
                      </div>
                    </div>

                    {/* 템플릿 이름 입력 모달 (인라인) */}
                    {showSaveTemplateModal && (
                      <div className="bg-amber-100/90 border border-amber-300 p-3 rounded-xl flex items-center gap-2 animate-in fade-in">
                        <input
                          type="text"
                          placeholder="새 템플릿 이름 (예: 지필대비 3회차 스파르타)"
                          value={newTemplateNameInput}
                          onChange={e => setNewTemplateNameInput(e.target.value)}
                          className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-xs font-bold focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => saveCurrentAsTemplate(newTemplateNameInput)}
                          className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-black hover:bg-amber-700 cursor-pointer"
                        >
                          저장
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowSaveTemplateModal(false)}
                          className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-800 font-bold"
                        >
                          취소
                        </button>
                      </div>
                    )}

                    {/* 1-5. 🧩 회수 방식 선택 (기존 일괄 vs 할부·누적 세트 분할) */}
                    {(() => {
                      const totalWrongCnt = wrongExamModal.wrongQuestions.length;
                      const isHighOrMany = totalWrongCnt >= 8 || wrongExamModal.student.grade.includes('고');
                      const baseMin = wrongExamDurationMode === 'unlimited' ? 0 : Math.max(1, wrongExamCustomMinutes);
                      const perQMin = totalWrongCnt > 0 && baseMin > 0 ? +(baseMin / totalWrongCnt).toFixed(1) : 0;
                      return (
                        <div className="space-y-2">
                          <label className="text-xs font-black text-amber-950 flex items-center justify-between">
                            <span>🧩 보물회수 분할 방식 선택</span>
                            {isHighOrMany && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-black border border-rose-200">
                                오답 {totalWrongCnt}문항 · 할부·누적 추천
                              </span>
                            )}
                          </label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              onClick={() => setInstallmentEnabled(false)}
                              className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer ${
                                !installmentEnabled
                                  ? 'border-amber-500 bg-white shadow-xs ring-1 ring-amber-400'
                                  : 'border-amber-200/70 bg-white/60 hover:bg-white'
                              }`}
                            >
                              <div className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                                <span>📦 기존 일괄 회수 (전체 한 번에)</span>
                              </div>
                              <p className="text-[10px] text-slate-500 mt-1 leading-snug">
                                틀린 {totalWrongCnt}문항 전체를 1회차~N회차까지 매번 통째로 반복합니다.
                              </p>
                              <p className="text-[10px] font-bold text-amber-800 mt-1.5 pt-1 border-t border-amber-100">
                                ⏱️ {baseMin > 0 ? `상단 ${baseMin}분 = 1회차 시간 → 이후 타임어택` : '전체 자율(무제한) 진행'}
                              </p>
                            </button>

                            <button
                              type="button"
                              onClick={() => setInstallmentEnabled(true)}
                              className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer relative ${
                                installmentEnabled
                                  ? 'border-amber-500 bg-white shadow-xs ring-1 ring-amber-400'
                                  : 'border-amber-200/70 bg-white/60 hover:bg-white'
                              }`}
                            >
                              {isHighOrMany && (
                                <span className="absolute -top-2 right-3 px-2 py-0.5 rounded-full bg-gradient-to-r from-rose-500 to-amber-500 text-white text-[9px] font-black shadow-xs">
                                  고등·대량 최적
                                </span>
                              )}
                              <div className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                                <span>🧩 할부·누적 회수 (세트 분할 + 기억소환)</span>
                              </div>
                              <p className="text-[10px] text-slate-500 mt-1 leading-snug">
                                {installmentChunkSize}문항씩 쪼개 집중 회전 + 다음 세트에 이전 문제를 중복 없이 순환 투입
                              </p>
                              <p className="text-[10px] font-bold text-amber-800 mt-1.5 pt-1 border-t border-amber-100">
                                ⏱️ {baseMin > 0 ? `문항당 약 ${perQMin}분 × 세트 문항수 = 1바퀴 시간` : '전체 자율(무제한) 진행'}
                              </p>
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {/* 2. 회차/할부 설정 & 믹싱 옵션 */}
                    {!installmentEnabled ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* 회차 반복 설정 */}
                        <div className="bg-white/80 p-3 rounded-xl border border-amber-200 space-y-1.5">
                          <label className="text-xs font-black text-amber-950 flex items-center justify-between">
                            <span>🔁 회차 반복 설정 (무제한)</span>
                            <span className="text-[10px] text-amber-700 font-bold">상한선 없음</span>
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min={1}
                              value={treasureRounds}
                              onChange={e => setTreasureRounds(Math.max(1, parseInt(e.target.value, 10) || 1))}
                              className="w-20 px-3 py-1.5 rounded-lg border border-amber-300 text-xs font-black text-center focus:outline-none focus:border-amber-500 bg-white"
                            />
                            <span className="text-xs font-bold text-slate-600">회차 반복</span>
                            <div className="flex items-center gap-1 ml-auto">
                              {[2, 3, 4, 5].map(n => (
                                <button
                                  key={n}
                                  type="button"
                                  onClick={() => setTreasureRounds(n)}
                                  className={`px-2 py-1 rounded text-[10px] font-black transition-all cursor-pointer ${
                                    treasureRounds === n
                                      ? 'bg-amber-500 text-white shadow-xs'
                                      : 'bg-amber-100/70 text-amber-800 hover:bg-amber-200'
                                  }`}
                                >
                                  {n}회
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        {/* 문항 믹싱 토글 */}
                        <div className="bg-white/80 p-3 rounded-xl border border-amber-200 flex items-center justify-between">
                          <div className="space-y-0.5">
                            <span className="text-xs font-black text-amber-950 flex items-center gap-1">
                              <span className="text-sm">🔀</span> 문항 무작위 믹싱
                            </span>
                            <p className="text-[10px] text-slate-500 font-medium">
                              회차마다 문제 순서를 섞어 외워서 풀기 방지
                            </p>
                          </div>
                          <label className="relative inline-flex items-center cursor-pointer">
                            <input
                              type="checkbox"
                              checked={treasureShuffle}
                              onChange={e => setTreasureShuffle(e.target.checked)}
                              className="sr-only peer"
                            />
                            <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-amber-500"></div>
                          </label>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {/* 2-A. 세트 크기 / 기본 바퀴수 / 문항 믹싱 */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          {/* 세트당 문항 수 */}
                          <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-2">
                            <label className="text-xs font-black text-amber-950 flex items-center justify-between">
                              <span>✂️ 세트당 문항 수</span>
                              <span className="text-[10px] text-amber-700 font-bold">
                                {Math.ceil(wrongExamModal.wrongQuestions.length / Math.max(1, installmentChunkSize))}세트 분할
                              </span>
                            </label>
                            <div className="flex items-center gap-1 flex-wrap">
                              {[3, 4, 5, 6].map(sz => (
                                <button
                                  key={sz}
                                  type="button"
                                  onClick={() => {
                                    setInstallmentChunkSize(sz);
                                    setInstallmentSetRounds({});
                                    setInstallmentSetStartDurations({});
                                    setInstallmentManualSetDurations({});
                                  }}
                                  className={`px-2 py-1 rounded text-[11px] font-black cursor-pointer ${
                                    installmentChunkSize === sz
                                      ? 'bg-amber-500 text-white shadow-xs'
                                      : 'bg-amber-100/70 text-amber-800 hover:bg-amber-200'
                                  }`}
                                >
                                  {sz}개
                                </button>
                              ))}
                              <input
                                type="number"
                                min={1}
                                max={Math.max(1, wrongExamModal.wrongQuestions.length)}
                                value={installmentChunkSize}
                                onChange={e => {
                                  const v = Math.max(1, parseInt(e.target.value, 10) || 5);
                                  setInstallmentChunkSize(v);
                                  setInstallmentSetRounds({});
                                  setInstallmentSetStartDurations({});
                                  setInstallmentManualSetDurations({});
                                }}
                                className="w-12 px-1.5 py-1 rounded border border-amber-300 text-center text-xs font-black bg-white ml-auto"
                              />
                            </div>
                          </div>

                          {/* 세트당 기본 바퀴 수 */}
                          <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-2">
                            <label className="text-xs font-black text-amber-950 flex items-center justify-between">
                              <span>🔁 세트당 기본 바퀴</span>
                              <span className="text-[10px] text-amber-700 font-bold">디폴트 5바퀴</span>
                            </label>
                            <div className="flex items-center gap-1 flex-wrap">
                              {[3, 5, 7].map(rd => (
                                <button
                                  key={rd}
                                  type="button"
                                  onClick={() => setInstallmentDefaultRounds(rd)}
                                  className={`px-2 py-1 rounded text-[11px] font-black cursor-pointer ${
                                    installmentDefaultRounds === rd
                                      ? 'bg-amber-500 text-white shadow-xs'
                                      : 'bg-amber-100/70 text-amber-800 hover:bg-amber-200'
                                  }`}
                                >
                                  {rd}바퀴
                                </button>
                              ))}
                              <input
                                type="number"
                                min={1}
                                value={installmentDefaultRounds}
                                onChange={e => setInstallmentDefaultRounds(Math.max(1, parseInt(e.target.value, 10) || 1))}
                                className="w-12 px-1.5 py-1 rounded border border-amber-300 text-center text-xs font-black bg-white ml-auto"
                              />
                            </div>
                          </div>

                          {/* 문항 믹싱 & 뱃지 */}
                          <div className="bg-white/90 p-3 rounded-xl border border-amber-200 flex flex-col justify-between gap-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-black text-amber-950">🔀 바퀴별 셔플</span>
                              <label className="relative inline-flex items-center cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={treasureShuffle}
                                  onChange={e => setTreasureShuffle(e.target.checked)}
                                  className="sr-only peer"
                                />
                                <div className="w-8 h-4.5 bg-slate-200 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-3.5 after:w-3.5 after:transition-all peer-checked:bg-amber-500"></div>
                              </label>
                            </div>
                            <label className="flex items-center gap-1.5 cursor-pointer select-none text-[10px] font-bold text-slate-600">
                              <input
                                type="checkbox"
                                checked={installmentShowRecallBadge}
                                onChange={e => setInstallmentShowRecallBadge(e.target.checked)}
                                className="rounded text-amber-600 w-3.5 h-3.5 cursor-pointer"
                              />
                              <span>💎 기억소환 뱃지 표시</span>
                            </label>
                          </div>
                        </div>

                        {/* 2-B. 확정 3대 세부 옵션 (리콜 추출 / 쌍둥이 처리 / 해금 규칙) */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                          {/* 옵션 1: 리콜 추출 방식 */}
                          <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-1.5">
                            <span className="text-[11px] font-black text-amber-950 block">🧠 이전 세트 리콜 추출</span>
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() => setInstallmentRecallMode('per_set')}
                                className={`w-full px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                                  installmentRecallMode === 'per_set'
                                    ? 'bg-amber-50 border-amber-500 text-amber-950'
                                    : 'bg-slate-50 border-slate-200 text-slate-600'
                                }`}
                              >
                                <span>각 묶음별 1문항씩</span>
                                <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500 text-white font-black">기본 추천</span>
                              </button>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setInstallmentRecallMode('cumulative_pool')}
                                  className={`flex-1 px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold cursor-pointer ${
                                    installmentRecallMode === 'cumulative_pool'
                                      ? 'bg-amber-50 border-amber-500 text-amber-950'
                                      : 'bg-slate-50 border-slate-200 text-slate-600'
                                  }`}
                                >
                                  이전 풀에서 고정 추출
                                </button>
                                {installmentRecallMode === 'cumulative_pool' && (
                                  <input
                                    type="number"
                                    min={1}
                                    max={5}
                                    value={installmentRecallPoolCount}
                                    onChange={e => setInstallmentRecallPoolCount(Math.max(1, parseInt(e.target.value, 10) || 1))}
                                    className="w-11 px-1.5 py-1 rounded-lg border border-amber-400 text-center text-xs font-black bg-white"
                                    title="바퀴당 추출 문항 수"
                                  />
                                )}
                              </div>
                            </div>
                          </div>

                          {/* 옵션 2: 쌍둥이 모드 리콜 문항 */}
                          <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-1.5">
                            <span className="text-[11px] font-black text-amber-950 block">👯 쌍둥이 리콜 출제 기준</span>
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() => setInstallmentRecallTwinMode('same')}
                                className={`w-full px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                                  installmentRecallTwinMode === 'same'
                                    ? 'bg-amber-50 border-amber-500 text-amber-950'
                                    : 'bg-slate-50 border-slate-200 text-slate-600'
                                }`}
                              >
                                <span>동일 문항 재출제</span>
                                <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500 text-white font-black">기본</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setInstallmentRecallTwinMode('next_twin')}
                                disabled={wrongExamMode !== 'twin'}
                                className={`w-full px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold flex items-center justify-between cursor-pointer disabled:opacity-45 ${
                                  installmentRecallTwinMode === 'next_twin'
                                    ? 'bg-purple-50 border-purple-500 text-purple-950'
                                    : 'bg-slate-50 border-slate-200 text-slate-600'
                                }`}
                              >
                                <span>다음 차수 쌍둥이 승급</span>
                                <span className="text-[9px] text-purple-600 font-bold">변형</span>
                              </button>
                            </div>
                          </div>

                          {/* 옵션 3: 세트 해금 방식 */}
                          <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-1.5">
                            <span className="text-[11px] font-black text-amber-950 block">🔓 학생 세트 해금 규칙</span>
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() => setInstallmentUnlockMode('sequential')}
                                className={`w-full px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                                  installmentUnlockMode === 'sequential'
                                    ? 'bg-amber-50 border-amber-500 text-amber-950'
                                    : 'bg-slate-50 border-slate-200 text-slate-600'
                                }`}
                              >
                                <span>완료 시 순차 해금</span>
                                <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500 text-white font-black">기본</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setInstallmentUnlockMode('free')}
                                className={`w-full px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                                  installmentUnlockMode === 'free'
                                    ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                                    : 'bg-slate-50 border-slate-200 text-slate-600'
                                }`}
                              >
                                <span>자유 선택 (전체 오픈)</span>
                                <span className="text-[9px] text-emerald-700 font-bold">자율</span>
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* 2-C. 실시간 세트 분할 미리보기 & 세트별 개별 바퀴수 / 시작시간 / 수동 시간 조정 */}
                        {(() => {
                          const baseMin = wrongExamDurationMode === 'unlimited' ? 0 : Math.max(1, wrongExamCustomMinutes);
                          const isManualActive = treasureTimeMode === 'manual' && baseMin > 0;
                          const hasAnyPinnedStart = installmentPreview.sets.some(s => s.isPinnedStart);

                          const updateSetStartDuration = (setIdx: number, nextMin: number) => {
                            const clamped = Math.max(1, Math.min(300, Math.round(nextMin)));
                            setInstallmentSetStartDurations(prev => ({ ...prev, [setIdx]: clamped }));
                            if (treasureTimeMode === 'manual') {
                              setInstallmentManualSetDurations(prev => {
                                if (!(setIdx in prev)) return prev;
                                const copy = { ...prev };
                                delete copy[setIdx];
                                return copy;
                              });
                            }
                          };

                          const applyUniformStartToAllSets = (targetMin: number) => {
                            const clamped = Math.max(1, Math.min(300, Math.round(targetMin)));
                            const nextMap: Record<number, number> = {};
                            installmentPreview.sets.forEach(s => {
                              nextMap[s.setIndex] = clamped;
                            });
                            setInstallmentSetStartDurations(nextMap);
                            if (treasureTimeMode === 'manual') setInstallmentManualSetDurations({});
                          };

                          const applyRecallBonusToAllSets = (bonusPerRecall: number) => {
                            const safeBonus = Math.max(0, Math.min(30, Math.round(bonusPerRecall)));
                            const firstBase = installmentPreview.sets[0]?.effectiveStartMin || Math.max(1, installmentUniformStartInput);
                            const nextMap: Record<number, number> = {};
                            installmentPreview.sets.forEach(s => {
                              nextMap[s.setIndex] = Math.max(1, firstBase + s.recallCount * safeBonus);
                            });
                            setInstallmentSetStartDurations(nextMap);
                            if (treasureTimeMode === 'manual') setInstallmentManualSetDurations({});
                          };

                          return (
                            <div className="bg-white/95 border border-amber-300 rounded-xl p-3 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                                  <span>🗓️</span> 할부·누적 코스 미리보기 (묶음별 바퀴수 · 시작시간 개별 설정)
                                </span>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                                    🔀 바퀴마다 이전 문항 겹침 없이 순환 투입
                                  </span>
                                  <span className="text-[10px] font-black text-indigo-800 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
                                    총 {installmentPreview.totalCourseRounds}바퀴 · {baseMin === 0 ? '자율(무제한)' : `누적 약 ${installmentPreview.totalCourseMinutes}분`}
                                  </span>
                                </div>
                              </div>

                              {/* ⏱️ 묶음당 시작시간 원클릭 빠른 설정 바 */}
                              {baseMin > 0 && (
                                <div className="flex flex-wrap items-center justify-between gap-2 bg-indigo-50/70 border border-indigo-200 rounded-lg px-2.5 py-2 text-[10.5px]">
                                  <span className="font-black text-indigo-950 flex items-center gap-1">
                                    <span>⏱️</span> 묶음당 1바퀴 시작시간:
                                  </span>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <div className="flex items-center gap-1 bg-white border border-indigo-200 rounded-md px-1.5 py-0.5">
                                      <input
                                        type="number"
                                        min={1}
                                        max={180}
                                        value={installmentUniformStartInput}
                                        onChange={e => setInstallmentUniformStartInput(Math.max(1, parseInt(e.target.value, 10) || 1))}
                                        className="w-10 text-center font-black text-[11px] text-indigo-900 focus:outline-none"
                                      />
                                      <span className="text-slate-500 font-bold">분</span>
                                      <button
                                        type="button"
                                        onClick={() => applyUniformStartToAllSets(installmentUniformStartInput)}
                                        className="px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-black cursor-pointer"
                                      >
                                        전 묶음 동일 적용
                                      </button>
                                    </div>

                                    <div className="flex items-center gap-1 bg-white border border-amber-300 rounded-md px-1.5 py-0.5">
                                      <span className="text-amber-900 font-bold">리콜 1문항당 +</span>
                                      <input
                                        type="number"
                                        min={0}
                                        max={30}
                                        value={installmentRecallBonusMin}
                                        onChange={e => setInstallmentRecallBonusMin(Math.max(0, parseInt(e.target.value, 10) || 0))}
                                        className="w-8 text-center font-black text-[11px] text-amber-900 focus:outline-none"
                                      />
                                      <span className="text-slate-500 font-bold">분</span>
                                      <button
                                        type="button"
                                        onClick={() => applyRecallBonusToAllSets(installmentRecallBonusMin)}
                                        className="px-1.5 py-0.5 rounded bg-amber-500 hover:bg-amber-600 text-white font-black cursor-pointer"
                                        title="1묶음 시작시간을 기준으로 이후 묶음에 리콜 문항 수만큼 시간 자동 가산"
                                      >
                                        가산 적용
                                      </button>
                                    </div>

                                    {hasAnyPinnedStart && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setInstallmentSetStartDurations({});
                                          if (treasureTimeMode === 'manual') setInstallmentManualSetDurations({});
                                        }}
                                        className="px-2 py-1 rounded-md bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
                                      >
                                        상단({baseMin}분) 비례 복원
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}

                              {isManualActive && (
                                <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50/90 border border-amber-200 rounded-lg px-2.5 py-1.5 text-[10.5px]">
                                  <span className="font-bold text-amber-900">
                                    ✏️ 아래 각 묶음 카드 안의 바퀴별 시간(분)을 직접 입력할 수 있습니다.
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => populateManualDurationsFromBase(true)}
                                      className="px-2 py-0.5 rounded bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-black cursor-pointer"
                                    >
                                      시작시간 기준 -{treasurePercentReduction}% 채우기
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => populateManualDurationsFromBase(false)}
                                      className="px-2 py-0.5 rounded bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
                                    >
                                      1바퀴 동일시간 채우기
                                    </button>
                                  </div>
                                </div>
                              )}

                              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                                {installmentPreview.sets.map((s) => {
                                  const sIdx = s.setIndex;
                                  const firstDur = s.roundDurations[0] ?? 0;
                                  const lastDur = s.roundDurations[s.roundDurations.length - 1] ?? firstDur;

                                  return (
                                    <div
                                      key={sIdx}
                                      className={`p-2.5 rounded-xl border space-y-2 flex flex-col justify-between ${
                                        sIdx === 0
                                          ? 'bg-slate-50 border-slate-200'
                                          : 'bg-amber-50/50 border-amber-200'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between text-[11px] font-black text-slate-800">
                                        <span>{sIdx + 1}묶음</span>
                                        <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-700 text-[9px]">
                                          #{s.startNum}~#{s.endNum}
                                        </span>
                                      </div>

                                      <div className="text-[11px] leading-snug bg-white rounded-lg p-2 border border-slate-200/80">
                                        <div className="font-bold text-slate-700">신규 {s.coreCount}문항</div>
                                        {s.recallCount > 0 ? (
                                          <div className="font-black text-amber-700">
                                            + 리콜 {s.recallCount}문항
                                          </div>
                                        ) : (
                                          <div className="text-[10px] text-slate-400">(리콜 없음)</div>
                                        )}
                                        <div className="font-black text-indigo-700 mt-0.5 pt-0.5 border-t border-slate-100">
                                          = 바퀴당 {s.activeCount}문항
                                        </div>
                                      </div>

                                      <div className="flex items-center justify-between bg-white border border-amber-300 rounded-lg px-1.5 py-1">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setInstallmentSetRounds(prev => ({
                                              ...prev,
                                              [sIdx]: Math.max(1, (prev[sIdx] ?? installmentDefaultRounds) - 1),
                                            }))
                                          }
                                          className="w-5 h-5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 font-black text-xs flex items-center justify-center cursor-pointer"
                                        >
                                          -
                                        </button>
                                        <span className="text-[11px] font-black text-slate-900">
                                          {s.setRounds}바퀴
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setInstallmentSetRounds(prev => ({
                                              ...prev,
                                              [sIdx]: (prev[sIdx] ?? installmentDefaultRounds) + 1,
                                            }))
                                          }
                                          className="w-5 h-5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 font-black text-xs flex items-center justify-center cursor-pointer"
                                        >
                                          +
                                        </button>
                                      </div>

                                      {/* ⏱️ 묶음별 1바퀴 시작시간 설정 컨트롤 */}
                                      {baseMin > 0 && (
                                        <div className={`rounded-lg px-1.5 py-1 border space-y-1 ${
                                          s.isPinnedStart
                                            ? 'bg-indigo-50/70 border-indigo-300'
                                            : 'bg-white border-slate-200'
                                        }`}>
                                          <div className="flex items-center justify-between text-[9.5px] font-bold">
                                            <span className="text-slate-600">⏱️ 시작시간</span>
                                            {s.isPinnedStart ? (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setInstallmentSetStartDurations(prev => {
                                                    const copy = { ...prev };
                                                    delete copy[sIdx];
                                                    return copy;
                                                  });
                                                }}
                                                className="text-indigo-700 hover:text-indigo-900 font-black cursor-pointer"
                                                title="클릭 시 상단 시간 비례 자동 계산으로 복원"
                                              >
                                                📌고정 ×
                                              </button>
                                            ) : (
                                              <span className="text-slate-400">비례자동</span>
                                            )}
                                          </div>
                                          <div className="flex items-center justify-between gap-1">
                                            <button
                                              type="button"
                                              onClick={() => updateSetStartDuration(sIdx, s.effectiveStartMin - 1)}
                                              className="w-5 h-5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-xs flex items-center justify-center cursor-pointer"
                                            >
                                              -
                                            </button>
                                            <div className="flex items-center gap-0.5">
                                              <input
                                                type="number"
                                                min={1}
                                                max={300}
                                                value={s.effectiveStartMin}
                                                onChange={e => updateSetStartDuration(sIdx, parseInt(e.target.value, 10) || 1)}
                                                className="w-10 text-center text-[11px] font-black text-indigo-950 bg-white border border-indigo-200 rounded py-0.2 focus:outline-none"
                                              />
                                              <span className="text-[10px] font-bold text-slate-500">분</span>
                                            </div>
                                            <button
                                              type="button"
                                              onClick={() => updateSetStartDuration(sIdx, s.effectiveStartMin + 1)}
                                              className="w-5 h-5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-xs flex items-center justify-center cursor-pointer"
                                            >
                                              +
                                            </button>
                                          </div>
                                        </div>
                                      )}

                                      {baseMin === 0 ? (
                                        <div className="text-[10px] font-bold text-emerald-700 text-center bg-emerald-50 rounded-md py-1 border border-emerald-200">
                                          ♾️ 자율 학습 (무제한)
                                        </div>
                                      ) : isManualActive ? (
                                        <div className="space-y-1 bg-white rounded-lg p-1.5 border border-amber-200">
                                          <div className="grid grid-cols-2 gap-1">
                                            {s.roundDurations.map((dur, rIdx) => (
                                              <label key={rIdx} className="flex items-center justify-between gap-1 text-[9.5px] font-bold text-slate-600 bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
                                                <span>{rIdx + 1}바퀴</span>
                                                <div className="flex items-center gap-0.5">
                                                  <input
                                                    type="number"
                                                    min={1}
                                                    max={180}
                                                    value={dur}
                                                    onChange={e => {
                                                      const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                                                      setInstallmentManualSetDurations(prev => {
                                                        const baseArr = prev[sIdx]
                                                          ? [...prev[sIdx]]
                                                          : [...s.roundDurations];
                                                        while (baseArr.length < s.setRounds) {
                                                          baseArr.push(s.roundDurations[baseArr.length] ?? s.effectiveStartMin);
                                                        }
                                                        baseArr[rIdx] = val;
                                                        return { ...prev, [sIdx]: baseArr };
                                                      });
                                                    }}
                                                    className="w-9 text-center font-black text-[10px] text-amber-900 bg-white border border-amber-300 rounded py-0.2 focus:outline-none"
                                                  />
                                                  <span>분</span>
                                                </div>
                                              </label>
                                            ))}
                                          </div>
                                          <div className="text-[9.5px] font-black text-amber-800 text-center pt-0.5 border-t border-slate-100">
                                            소계 {s.setTotalMin}분
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="space-y-1 text-center bg-white/90 rounded-lg p-1.5 border border-slate-200/70">
                                          <div className="text-[10px] font-black text-slate-700">
                                            {firstDur === lastDur
                                              ? `⏱️ 바퀴당 ${firstDur}분`
                                              : `⏱️ 1바퀴 ${firstDur}분 ➔ ${s.setRounds}바퀴 ${lastDur}분`}
                                          </div>
                                          {s.roundDurations.length > 1 && (
                                            <div className="text-[9px] text-slate-500 font-medium leading-tight">
                                              {s.roundDurations.map((d, idx) => `${idx + 1}R:${d}`).join(' · ')}분
                                            </div>
                                          )}
                                          <div className="text-[9.5px] font-black text-indigo-700">
                                            소계 {s.setTotalMin}분
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {/* 3. 타임어택 방식 라디오 카드 */}
                    <div className="space-y-2">
                      <label className="text-xs font-black text-amber-950 block">
                        ⏱️ 타임어택 (시간 단축) 방식 선택
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {[
                          { id: 'percent', label: '일괄 % 감소', desc: '매회 동일 % 단축' },
                          { id: 'manual', label: '회차별 직접 입력', desc: '회차·바퀴별 분 지정' },
                          { id: 'variable_percent', label: '단계별 가변 %', desc: '회차 사이별 차등 단축' },
                          { id: 'fixed', label: '고정 시간', desc: '동일 시간 반복' },
                        ].map(m => (
                          <div
                            key={m.id}
                            onClick={() => {
                              const nextMode = m.id as TimeAttackMode;
                              setTreasureTimeMode(nextMode);
                              if (nextMode === 'manual') {
                                if (!installmentEnabled && treasureManualDurations.length < treasureRounds) {
                                  populateManualDurationsFromBase(true);
                                }
                              }
                            }}
                            className={`p-2 rounded-xl border-2 cursor-pointer transition-all text-center select-none ${
                              treasureTimeMode === m.id
                                ? 'border-amber-500 bg-white shadow-xs ring-1 ring-amber-400'
                                : 'border-amber-200/70 bg-white/60 hover:bg-white'
                            }`}
                          >
                            <span className="text-xs font-black text-amber-950 block">{m.label}</span>
                            <span className="text-[9px] text-slate-500 block mt-0.5">{m.desc}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* 4. 타임어택 세부 옵션 인풋 */}
                    {treasureTimeMode === 'percent' && (
                      <div className="bg-white/80 p-3 rounded-xl border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-amber-900">회차당 시간 감소율:</span>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {[10, 15, 20, 25].map(p => (
                            <button
                              key={p}
                              type="button"
                              onClick={() => setTreasurePercentReduction(p)}
                              className={`px-2 py-1 rounded text-[11px] font-black cursor-pointer ${
                                treasurePercentReduction === p
                                  ? 'bg-amber-500 text-white'
                                  : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                              }`}
                            >
                              -{p}%
                            </button>
                          ))}
                          <input
                            type="number"
                            min={0}
                            max={50}
                            value={treasurePercentReduction}
                            onChange={e => setTreasurePercentReduction(Math.max(0, parseInt(e.target.value, 10) || 0))}
                            className="w-14 px-2 py-1 rounded border border-amber-300 text-center font-black text-xs"
                          />
                          <span className="font-bold text-slate-500">%</span>
                        </div>
                      </div>
                    )}

                    {treasureTimeMode === 'manual' && (
                      <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-2 text-xs">
                        {wrongExamDurationMode === 'unlimited' ? (
                          <div className="text-[11px] font-bold text-emerald-700">
                            ♾️ 상단에서 <strong>시간제한 없음(자율)</strong>이 선택되어 있습니다. 회차별 분을 직접 입력하려면 상단에서 <strong>제한시간 설정</strong>을 선택해주세요.
                          </div>
                        ) : installmentEnabled ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="font-bold text-amber-900">
                              ✏️ 할부·누적 모드에서는 위의 <strong>할부·누적 코스 미리보기</strong> 각 묶음 카드 안에서 바퀴별 시간을 직접 수정할 수 있습니다.
                            </span>
                            <button
                              type="button"
                              onClick={() => populateManualDurationsFromBase(true)}
                              className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-black text-[10.5px] cursor-pointer shrink-0"
                            >
                              상단({wrongExamCustomMinutes}분) 기준 자동 채우기
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-black text-amber-950">✏️ 회차별 제한 시간 직접 입력 (1회차는 상단 시간과 동기화)</span>
                              <button
                                type="button"
                                onClick={() => populateManualDurationsFromBase(true)}
                                className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-black text-[10.5px] cursor-pointer"
                              >
                                상단({wrongExamCustomMinutes}분) -{treasurePercentReduction}% 기준 채우기
                              </button>
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                              {Array.from({ length: Math.min(12, treasureRounds) }, (_, idx) => {
                                const r = idx + 1;
                                const currentVal =
                                  treasureManualDurations[idx] && treasureManualDurations[idx] > 0
                                    ? treasureManualDurations[idx]
                                    : calculateRoundDuration(
                                        Math.max(1, wrongExamCustomMinutes),
                                        r,
                                        'percent',
                                        treasurePercentReduction
                                      );
                                return (
                                  <label
                                    key={r}
                                    className="flex items-center gap-1.5 bg-amber-50/70 border border-amber-200 rounded-lg px-2 py-1"
                                  >
                                    <span className="text-[11px] font-black text-amber-900">{r}회차</span>
                                    <input
                                      type="number"
                                      min={1}
                                      max={300}
                                      value={currentVal}
                                      onChange={e => {
                                        const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                                        setTreasureManualDurations(prev => {
                                          const baseArr = Array.from({ length: Math.max(treasureRounds, prev.length) }, (__, i2) =>
                                            prev[i2] && prev[i2] > 0
                                              ? prev[i2]
                                              : calculateRoundDuration(
                                                  Math.max(1, wrongExamCustomMinutes),
                                                  i2 + 1,
                                                  'percent',
                                                  treasurePercentReduction
                                                )
                                          );
                                          baseArr[idx] = val;
                                          return baseArr;
                                        });
                                        if (idx === 0) {
                                          setWrongExamCustomMinutes(val);
                                        }
                                      }}
                                      className="w-12 px-1 py-0.5 rounded border border-amber-300 bg-white text-center font-black text-xs text-slate-900"
                                    />
                                    <span className="text-[10px] font-bold text-slate-500">분</span>
                                  </label>
                                );
                              })}
                              {treasureRounds > 12 && (
                                <span className="text-[10px] font-bold text-amber-700">
                                  (13~{treasureRounds}회차는 상단 기준시간 유지)
                                </span>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {treasureTimeMode === 'variable_percent' && (() => {
                      const maxRoundsForSteps = installmentEnabled
                        ? Math.max(2, ...installmentPreview.sets.map(s => s.setRounds))
                        : Math.max(2, treasureRounds);
                      const stepCount = Math.min(8, Math.max(1, maxRoundsForSteps - 1));
                      const unitLabel = installmentEnabled ? '바퀴' : '회차';
                      return (
                        <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-black text-amber-950">📉 단계별 시간 감소율(%) 직접 지정</span>
                            <span className="text-[10px] text-slate-500 font-bold">직전 {unitLabel} 대비 단축률</span>
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            {Array.from({ length: stepCount }, (_, idx) => {
                              const pVal = treasureVariableReductions[idx] ?? treasurePercentReduction;
                              return (
                                <label
                                  key={idx}
                                  className="flex items-center gap-1 bg-amber-50/70 border border-amber-200 rounded-lg px-2 py-1"
                                >
                                  <span className="text-[10.5px] font-black text-amber-900">
                                    {idx + 1}➔{idx + 2}{unitLabel}
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={70}
                                    value={pVal}
                                    onChange={e => {
                                      const val = Math.max(0, Math.min(70, parseInt(e.target.value, 10) || 0));
                                      setTreasureVariableReductions(prev => {
                                        const next = [...prev];
                                        next[idx] = val;
                                        return next;
                                      });
                                    }}
                                    className="w-11 px-1 py-0.5 rounded border border-amber-300 bg-white text-center font-black text-xs text-slate-900"
                                  />
                                  <span className="text-[10px] font-bold text-slate-500">%</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                    {/* 5. ⏱️ 실시간 회차별 타임라인 미리보기 (일반 일괄 모드용) */}
                    {!installmentEnabled && (() => {
                      const baseMin = wrongExamDurationMode === 'unlimited' ? 0 : Math.max(1, wrongExamCustomMinutes);
                      const allDurs = Array.from({ length: Math.max(1, treasureRounds) }, (_, i) =>
                        calculateRoundDuration(
                          baseMin,
                          i + 1,
                          treasureTimeMode,
                          treasurePercentReduction,
                          treasureManualDurations,
                          treasureVariableReductions
                        )
                      );
                      const totalBatchMin = allDurs.reduce((acc, d) => acc + d, 0);

                      return (
                        <div className="bg-amber-900/5 border border-amber-200/80 rounded-xl p-3 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-black text-amber-900 flex items-center gap-1">
                              <span>🎯</span> 회차별 예상 타임어택 코스 미리보기:
                            </span>
                            <span className="text-[10px] font-black text-amber-900 bg-white/80 px-2 py-0.5 rounded-full border border-amber-200">
                              총 {treasureRounds}회차 · {baseMin === 0 ? '자율(무제한)' : `완주 누적 약 ${totalBatchMin}분`}
                            </span>
                          </div>
                          {baseMin === 0 ? (
                            <div className="text-xs font-bold text-emerald-700 py-1">
                              ♾️ 모든 {treasureRounds}회차가 시간제한 없음(자율 학습)으로 진행됩니다.
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 flex-wrap text-xs">
                              {allDurs.slice(0, 10).map((dur, i) => {
                                const r = i + 1;
                                return (
                                  <div key={r} className="flex items-center gap-1">
                                    <span className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 font-black text-amber-950 text-[11px] shadow-2xs">
                                      {r}회차: <strong className="text-amber-700 font-extrabold">{dur}분</strong>
                                    </span>
                                    {r < Math.min(10, treasureRounds) && (
                                      <span className="text-amber-400 font-bold">➔</span>
                                    )}
                                  </div>
                                );
                              })}
                              {treasureRounds > 10 && (
                                <span className="text-[10px] text-amber-600 font-bold">... (총 {treasureRounds}회차까지 진행)</span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>

              {/* 2. C안 안내 배너: 쌍둥이 없는 문항 Fallback 알림 */}
              {wrongExamMode === 'twin' && (() => {
                const total = wrongExamModal.wrongQuestions.length;
                const twinCount = wrongExamModal.wrongQuestions.filter(q => 
                  !!getAssignedTwinForQuestion(q, wrongExamModal.student.id, twinStrategy, selectedSpecificRound, twinQuestionOverrides)
                ).length;
                const noTwinCount = total - twinCount;

                if (noTwinCount > 0) {
                  return (
                    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex items-start gap-2.5 text-xs text-amber-900">
                      <AlertCircle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-black text-amber-800">
                          쌍둥이 미등록 문항 자동 원본 대체 안내
                        </p>
                        <p className="text-[11px] text-amber-700 leading-relaxed">
                          틀린 {total}문항 중 <strong>{noTwinCount}개 문항</strong>은 아직 쌍둥이 문제가 등록되지 않아 <strong>원본 문제로 대체 출제</strong>됩니다. (쌍둥이 {twinCount}문항 + 원본 {noTwinCount}문항)
                        </p>
                      </div>
                    </div>
                  );
                }
                return (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 flex items-center gap-2 text-xs text-emerald-800">
                    <Check size={15} className="text-emerald-600 shrink-0" />
                    <span>모든 틀린 문항({total}문항)에 대한 쌍둥이 문제가 완벽하게 준비되어 있습니다! 🎯</span>
                  </div>
                );
              })()}

              {/* 3. 출제 대상 문항 상세 리스트 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-600 px-0.5">
                  <span>출제될 문항 목록 (총 {wrongExamModal.wrongQuestions.length}문항)</span>
                  <span className="text-[11px] text-slate-400">
                    시간: {wrongExamDurationMode === 'unlimited' ? '무제한 (자율)' : `${wrongExamCustomMinutes}분`}
                  </span>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-2xl divide-y divide-slate-100 max-h-[240px] overflow-y-auto">
                  {wrongExamModal.wrongQuestions.map((q, idx) => {
                    const assignedTwin = wrongExamMode === 'twin'
                      ? getAssignedTwinForQuestion(q, wrongExamModal.student.id, twinStrategy, selectedSpecificRound, twinQuestionOverrides)
                      : null;
                    const availableTwins = wrongExamMode === 'twin' ? getAllAvailableTwinsForQuestion(q) : [];
                    const qNum = q.question_number ?? parseQuestionNumber(q);
                    const isChanging = changingTwinQuestionId === q.id;

                    return (
                      <div key={q.id || idx} className="p-2.5 space-y-1.5 hover:bg-white transition-colors relative">
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-5 h-5 rounded-md bg-slate-200 text-slate-700 font-black text-[10px] flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            {q.folder_name && (
                              <span className="px-1.5 py-0.2 bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold rounded text-[10px] shrink-0">
                                {q.folder_name}
                              </span>
                            )}
                            {extractSourceFileName(q) && (
                              <span className="px-1.5 py-0.2 bg-amber-50 text-amber-800 border border-amber-200 font-bold rounded text-[10px] shrink-0">
                                {extractSourceFileName(q)}
                              </span>
                            )}
                            {qNum && (
                              <span className="px-1.5 py-0.2 bg-violet-100 text-violet-700 font-bold rounded text-[10px] shrink-0">
                                {qNum}번
                              </span>
                            )}
                            <span className="font-bold text-slate-700 truncate max-w-[200px]" title={q.name}>
                              {q.name}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {wrongExamMode === 'twin' ? (
                              <>
                                {assignedTwin ? (
                                  <span className="px-2 py-0.5 bg-gradient-to-r from-purple-600 to-indigo-600 text-white rounded-md text-[10px] font-black shadow-2xs flex items-center gap-1">
                                    <span>👯 [{assignedTwin.roundName} 쌍둥이]</span>
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 bg-amber-100 text-amber-800 border border-amber-200 rounded-md text-[10px] font-bold">
                                    원본 문제로 대체
                                  </span>
                                )}

                                {/* 개별 문항 쌍둥이 회차 수동 변경 버튼 */}
                                <button
                                  type="button"
                                  onClick={() => setChangingTwinQuestionId(isChanging ? null : q.id)}
                                  className="px-1.5 py-0.5 text-[10px] font-bold text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded transition-colors cursor-pointer"
                                >
                                  {isChanging ? '닫기 ▲' : '변경 ▾'}
                                </button>
                              </>
                            ) : (
                              <span className="px-2 py-0.5 bg-slate-200 text-slate-700 rounded-md text-[10px] font-bold">
                                원본 문제
                              </span>
                            )}
                          </div>
                        </div>

                        {/* 개별 문항 쌍둥이 선택 팝오버 메뉴 */}
                        {isChanging && (
                          <div className="bg-purple-50/90 border border-purple-200 rounded-xl p-2 mt-1 space-y-1.5 text-xs animate-in fade-in duration-150">
                            <div className="flex items-center justify-between text-[11px] font-bold text-purple-900">
                              <span>이 문항의 출제 문제 변경:</span>
                              <button
                                type="button"
                                onClick={() => setChangingTwinQuestionId(null)}
                                className="text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
                              >
                                ✕
                              </button>
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {availableTwins.map(at => {
                                const isCurrent = assignedTwin?.roundName === at.roundName;
                                return (
                                  <button
                                    key={at.roundName}
                                    type="button"
                                    onClick={() => {
                                      setTwinQuestionOverrides(prev => ({
                                        ...prev,
                                        [q.id]: at,
                                      }));
                                      setChangingTwinQuestionId(null);
                                    }}
                                    className={`px-2 py-1 rounded text-[11px] font-bold transition-all cursor-pointer ${
                                      isCurrent
                                        ? 'bg-purple-600 text-white shadow-2xs'
                                        : 'bg-white text-purple-800 border border-purple-200 hover:bg-purple-100'
                                    }`}
                                  >
                                    {isCurrent ? `✓ ${at.roundName} 쌍둥이` : `${at.roundName} 쌍둥이`}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                onClick={() => {
                                  setTwinQuestionOverrides(prev => ({
                                    ...prev,
                                    [q.id]: 'original',
                                  }));
                                  setChangingTwinQuestionId(null);
                                }}
                                className={`px-2 py-1 rounded text-[11px] font-bold transition-all cursor-pointer ${
                                  twinQuestionOverrides[q.id] === 'original'
                                    ? 'bg-indigo-600 text-white'
                                    : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                                }`}
                              >
                                📄 원본 문제로 출제
                              </button>
                              {twinQuestionOverrides[q.id] !== undefined && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTwinQuestionOverrides(prev => {
                                      const next = { ...prev };
                                      delete next[q.id];
                                      return next;
                                    });
                                    setChangingTwinQuestionId(null);
                                  }}
                                  className="px-2 py-1 rounded text-[11px] font-bold text-slate-500 hover:text-slate-700 bg-white border border-slate-200 cursor-pointer"
                                >
                                  🔄 기본 전략대로 자동 선택
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 하단 액션 버튼 */}
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setWrongExamModal(null)}
                className="px-4 py-2.5 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleConfirmCreateWrongExam}
                disabled={creatingWrongExamModal}
                className={`px-5 py-2.5 text-white rounded-xl text-xs font-black shadow-lg transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer ${
                  treasureEnabled
                    ? 'bg-gradient-to-r from-amber-500 via-amber-600 to-rose-600 hover:from-amber-600 hover:to-rose-700 shadow-amber-500/20'
                    : 'bg-gradient-to-r from-purple-600 to-rose-600 hover:from-purple-700 hover:to-rose-700 shadow-rose-200'
                }`}
              >
                {creatingWrongExamModal ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>생성 및 배정 중...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={14} />
                    <span>
                      {treasureEnabled
                        ? (wrongExamMode === 'twin' ? '💎 보물회수 쌍둥이 시험지 생성 및 배정' : '💎 보물회수 시험지 생성 및 배정')
                        : (wrongExamMode === 'twin' ? '쌍둥이 오답 시험지 생성 및 배정' : '원본 오답 시험지 생성 및 배정')}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🌟 서술형 문항 채점 검토 모달 */}
      <DescriptiveGradingModal
        isOpen={isGradingModalOpen}
        onClose={() => setIsGradingModalOpen(false)}
        onGradedChange={() => loadInitialData()}
      />

      {/* 🌟 문항 단독 재추출 전/후 비교 검토 및 디버그 모달 */}
      {diffModalInfo && (
        <QuestionDiffModal
          isOpen={!!diffModalInfo}
          questionIndex={diffModalInfo.questionIndex}
          currentData={diffModalInfo.currentData}
          newData={diffModalInfo.newData}
          onApply={handleApplyExtractedDiff}
          onClose={() => setDiffModalInfo(null)}
        />
      )}

      {/* 🖨️ 시험지 인쇄 & 레이아웃 설정 모달 */}
      <ExamPrintModal
        isOpen={!!printModalExam}
        onClose={() => setPrintModalExam(null)}
        exam={printModalExam}
        students={students}
      />

      {/* 📥 100% 방탄 순수 PDF 직접 다운로드 진행 오버레이 모달 */}
      {pdfProgress && (
        <div className="fixed inset-0 z-[99999] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl border border-slate-100 text-center space-y-4 animate-in zoom-in-95">
            <div className="w-14 h-14 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center mx-auto text-2xl shadow-inner">
              📄
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900 tracking-tight">
                시험지 PDF 파일 제작 중...
              </h3>
              <p className="text-xs text-slate-500 font-semibold truncate mt-1">
                {pdfProgress.examTitle}
              </p>
            </div>

            {/* 진행률 바 */}
            <div className="space-y-1.5">
              <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden p-0.5 border border-slate-200">
                <div
                  className="h-full bg-gradient-to-r from-blue-500 to-indigo-600 rounded-full transition-all duration-300"
                  style={{ width: `${pdfProgress.percent}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-bold text-slate-400">
                <span>{pdfProgress.message}</span>
                <span className="text-blue-600 font-black">{pdfProgress.current} / {pdfProgress.total}쪽 ({pdfProgress.percent}%)</span>
              </div>
            </div>

            <div className="p-3 bg-blue-50/80 rounded-xl border border-blue-100 text-[11px] font-medium text-blue-900 text-left flex items-start gap-2 leading-relaxed">
              <span>💡</span>
              <span>프린터를 호출하지 않고, 내 PC 다운로드 폴더에 실제 <strong>.pdf</strong> 파일로 안전하게 저장됩니다.</span>
            </div>
          </div>
        </div>
      )}

      {/* ⏱️ 시험지 설정 및 정보 통합 수정 모달 (제목 + 시험시간 + 필터칩) */}
      {durationModalExam && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-5 shadow-2xl animate-in zoom-in-95 border border-slate-100 max-h-[90vh] flex flex-col">
            {/* 헤더 */}
            <div className="flex items-start justify-between border-b border-slate-100 pb-4 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-violet-100 text-violet-700 flex items-center justify-center shrink-0 shadow-2xs">
                  <Edit2 size={20} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-black text-slate-800 tracking-tight">
                    시험지 설정 및 정보 수정
                  </h3>
                  <p className="text-xs text-slate-500 font-bold truncate mt-0.5">
                    총 {durationModalExam.questions.length}문항 • {durationModalExam.grade}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDurationModalExam(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-400 hover:text-slate-600 transition-colors shrink-0 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* 본문 스크롤 */}
            <div className="space-y-5 overflow-y-auto pr-1 flex-1">
              {/* 1. 시험지 제목 수정 */}
              <div className="space-y-1.5">
                <label className="text-xs font-black text-slate-700 flex items-center justify-between">
                  <span>🏷️ 시험지 제목</span>
                  <span className="text-[10px] text-slate-400 font-normal">카드 및 학생 화면에 표시됩니다</span>
                </label>
                <input
                  type="text"
                  value={editTitleValue}
                  onChange={(e) => setEditTitleValue(e.target.value)}
                  placeholder="시험지 제목을 입력하세요"
                  className="w-full px-4 py-2.5 rounded-2xl border-2 border-slate-200 focus:border-violet-600 focus:outline-none text-sm font-black text-slate-900 bg-slate-50/50 focus:bg-white transition-all"
                />
              </div>

              {/* 2. 시험시간 설정 */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-slate-700">🕒 시험시간 설정</span>
                  <span className="text-xs text-slate-500 font-bold">
                    현재: <strong className="text-violet-700">{durationModalExam.duration_min > 0 ? `${durationModalExam.duration_min}분` : '무제한'}</strong>
                  </span>
                </div>

                {/* 제한시간 없음 (무제한) 토글 */}
                <label className={`flex items-center justify-between p-3 rounded-2xl border cursor-pointer select-none transition-all ${
                  editIsNoLimit ? 'bg-violet-50/80 border-violet-400 text-violet-900' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}>
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={editIsNoLimit}
                      onChange={(e) => setEditIsNoLimit(e.target.checked)}
                      className="w-4 h-4 text-violet-600 rounded border-slate-300 focus:ring-violet-500 cursor-pointer"
                    />
                    <div>
                      <span className="text-xs font-black block">제한시간 없음 (무제한 자율 학습)</span>
                      <span className="text-[10px] text-slate-400 font-normal">시간 압박 없이 자유롭게 풀이할 수 있습니다.</span>
                    </div>
                  </div>
                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg ${editIsNoLimit ? 'bg-violet-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                    {editIsNoLimit ? '무제한 ON' : 'OFF'}
                  </span>
                </label>

                {/* 시간 직접 입력 */}
                {!editIsNoLimit && (
                  <div className="space-y-2 animate-in fade-in duration-150">
                    <div className="relative">
                      <input
                        type="number"
                        min={1}
                        max={999}
                        value={editDurationValue === 0 ? '' : editDurationValue}
                        onChange={(e) => {
                          const v = e.target.value;
                          setEditDurationValue(v === '' ? 0 : Math.max(1, parseInt(v, 10) || 0));
                        }}
                        placeholder="예: 45"
                        className="w-full pl-4 pr-12 py-2.5 rounded-2xl border-2 border-slate-200 focus:border-violet-600 focus:outline-none text-sm font-black text-slate-900 bg-slate-50/50 focus:bg-white transition-all"
                      />
                      <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-black text-slate-400">
                        분
                      </span>
                    </div>

                    {/* 빠른 프리셋 버튼들 */}
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-slate-400">빠른 선택:</span>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {[30, 40, 45, 50, 60, 70, 80, 90, 100, 120].map((mins) => (
                          <button
                            key={mins}
                            type="button"
                            onClick={() => {
                              setEditDurationValue(mins);
                              setEditIsNoLimit(false);
                            }}
                            className={`px-2 py-1 rounded-xl text-[11px] font-black transition-all cursor-pointer ${
                              !editIsNoLimit && editDurationValue === mins
                                ? 'bg-violet-600 text-white shadow-xs'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                            }`}
                          >
                            {mins}분
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 3. 분류 필터칩 지정 */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-slate-700 flex items-center gap-1">
                    <span>🏷️ 분류 필터칩 지정 (다중 선택 가능)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsFilterStudioOpen(true)}
                    className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <span>⚙️ 새 필터칩 만들기/관리</span>
                  </button>
                </div>
                <p className="text-[10px] text-slate-400 leading-tight">
                  이 시험지에 달아둘 뱃지를 콕 눌러 선택하세요. 선택된 뱃지는 시험지 카드 상단에 고유 시각 효과와 함께 노출됩니다.
                </p>

                {filterChips.length === 0 ? (
                  <div className="p-3 bg-slate-50 rounded-xl text-center text-xs text-slate-400 border border-dashed">
                    등록된 필터칩이 없습니다. [새 필터칩 만들기]를 눌러 첫 필터칩을 생성해보세요!
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 flex-wrap p-2.5 bg-slate-50/70 rounded-2xl border border-slate-200/80">
                    {filterChips.map((chip) => {
                      const isSelected = editFilterChipIds.includes(chip.id);
                      return (
                        <FilterChipBadge
                          key={chip.id}
                          chip={chip}
                          size="sm"
                          isActive={isSelected}
                          onClick={() => {
                            setEditFilterChipIds((prev) =>
                              prev.includes(chip.id) ? prev.filter((id) => id !== chip.id) : [...prev, chip.id]
                            );
                          }}
                          className="cursor-pointer"
                        />
                      );
                    })}
                  </div>
                )}
              </div>

              <p className="text-[11px] leading-relaxed bg-amber-50/70 border border-amber-200/80 p-2.5 rounded-xl text-amber-800">
                💡 <strong>안내:</strong> 저장 시 시험지 제목, 시험시간, 필터칩 정보가 일괄 반영되어 목록과 학생 시험 화면에 즉시 적용됩니다.
              </p>
            </div>

            {/* 푸터 버튼 */}
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 shrink-0">
              <button
                type="button"
                onClick={() => setDurationModalExam(null)}
                className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                disabled={isSavingDuration}
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleSaveDuration}
                disabled={isSavingDuration || !editTitleValue.trim() || (!editIsNoLimit && (!editDurationValue || editDurationValue <= 0))}
                className="px-5 py-2.5 rounded-xl text-xs font-black bg-violet-600 hover:bg-violet-700 text-white shadow-md shadow-violet-200 transition-all flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {isSavingDuration ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>저장 중...</span>
                  </>
                ) : (
                  <>
                    <Check size={13} strokeWidth={3} />
                    <span>변경사항 저장</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🎨 필터칩 커스텀 스튜디오 모달 (추가 / 수정 / 삭제 / 순서변경) */}
      <FilterChipStudioModal
        isOpen={isFilterStudioOpen}
        onClose={() => setIsFilterStudioOpen(false)}
        chips={filterChips}
        onChipsUpdated={(newChips) => setFilterChips(newChips)}
        onPresetsUpdated={(newPresets) => setFilterPresets(newPresets)}
        onExamListRefresh={() => loadInitialData()}
      />

      {/* ⭐ 필터칩 조합 즐겨찾기 저장 및 관리 모달 */}
      <FilterPresetModal
        isOpen={isPresetModalOpen}
        onClose={() => setIsPresetModalOpen(false)}
        mode={presetModalMode}
        allChips={filterChips}
        selectedChipIds={selectedFilterChipIds}
        matchMode={filterMatchMode}
        presets={filterPresets}
        onPresetsUpdated={(newPresets) => setFilterPresets(newPresets)}
        onApplyPreset={(preset) => handleApplyPreset(preset)}
      />

      {/* 🌟 [신규 기능 1] 선택 시험지 일괄 학생 배정 모달 */}
      <BatchAssignModal
        isOpen={isBatchAssignModalOpen}
        onClose={() => setIsBatchAssignModalOpen(false)}
        selectedExamIds={Array.from(selectedExamIds)}
        exams={exams}
        students={students}
        onApply={handleBatchAssignApply}
      />

      {/* 🌟 [신규 기능 1] 선택 시험지 일괄 필터칩 관리 모달 */}
      <BatchFilterChipModal
        isOpen={isBatchChipModalOpen}
        onClose={() => setIsBatchChipModalOpen(false)}
        selectedExamIds={Array.from(selectedExamIds)}
        exams={exams}
        filterChips={filterChips}
        onApply={handleBatchChipApply}
      />

      {/* 🌟 [신규 기능 2] 학생 누적 시험 성적 리포트 및 추이 모달 */}
      <StudentPerformanceModal
        isOpen={!!perfModalStudent}
        onClose={() => setPerfModalStudent(null)}
        student={perfModalStudent}
      />

      {/* 🌟 [신규 기능] 배점 템플릿 보관함 & 원클릭("딸깍") 적용 모달 */}
      <ScoreTemplateModal
        isOpen={isScoreTemplateModalOpen}
        onClose={() => setIsScoreTemplateModalOpen(false)}
        currentQuestionCount={extractedQuestions.length}
        currentPoints={extractedQuestions.map((q) => Number(q.points) || 0)}
        onApplyTemplate={handleApplyScoreTemplate}
      />

      {/* 🌟 [신규] 생성된 시험지 문항 · 객관식 보기 관리 모달 */}
      <ExamChoicesEditModal
        exam={choicesEditExam}
        onClose={() => setChoicesEditExam(null)}
        onSaved={(updatedExam) => {
          setExams((prev) => prev.map((ex) => (ex.id === updatedExam.id ? updatedExam : ex)));
        }}
        onPreviewQuestion={(q) => setPreviewQuestion(q)}
      />

    </div>
  );
}
