export type MenuPermissionLevel = 'none' | 'read' | 'write';
export type ParentPermissionState = MenuPermissionLevel | 'custom';

export type TeacherMenuId =
  | 'dashboard'
  | 'students'
  | 'studentview'
  | 'classes'
  | 'reviewmgr'
  | 'textbookanalytics'
  | 'exammgr'
  | 'testdatamgr'
  | 'textbookpubmgr'
  | 'textbookdatamgr'
  | 'schedule'
  | 'videomgr'
  | 'monitoring'
  | 'library_deep_analysis'
  | 'notices';

export type TeacherMenuPermissionMap = Record<TeacherMenuId, MenuPermissionLevel>;
export type SparseTeacherPermissions = Partial<Record<TeacherMenuId, MenuPermissionLevel>>;

export const DEFAULT_TEACHER_MENU_LEVEL: MenuPermissionLevel = 'read';

export const ALL_TEACHER_MENU_IDS: TeacherMenuId[] = [
  'dashboard',
  'students',
  'studentview',
  'classes',
  'reviewmgr',
  'textbookanalytics',
  'exammgr',
  'testdatamgr',
  'textbookpubmgr',
  'textbookdatamgr',
  'schedule',
  'videomgr',
  'monitoring',
  'library_deep_analysis',
  'notices',
];

export interface PermissionMenuChildItem {
  id: TeacherMenuId;
  label: string;
  desc: string;
}

export interface PermissionMenuSingleNode {
  kind: 'single';
  id: TeacherMenuId;
  label: string;
  desc: string;
}

export interface PermissionMenuGroupNode {
  kind: 'group';
  id: string;
  label: string;
  desc: string;
  children: PermissionMenuChildItem[];
}

export type PermissionMenuTreeNode = PermissionMenuSingleNode | PermissionMenuGroupNode;

/**
 * GNB(navGroups) 구조와 1:1 매칭되는 메뉴 권한 트리
 * (※ '선생님 관리'는 최고 관리자 SUPER_ADMIN 전용이므로 트리에서 제외)
 */
export const MENU_PERMISSION_TREE: PermissionMenuTreeNode[] = [
  {
    kind: 'single',
    id: 'dashboard',
    label: '대시보드',
    desc: '학원 전체 현황 요약 및 바로가기',
  },
  {
    kind: 'group',
    id: 'group_students',
    label: '학생 관리',
    desc: '학생 정보 및 태블릿 화면 설정',
    children: [
      {
        id: 'students',
        label: '학생 기본 정보',
        desc: '학생 등록, 계정, 폴더 권한 및 명단 관리',
      },
      {
        id: 'studentview',
        label: '학생화면 관리',
        desc: '학생 태블릿 화면 상단 메뉴 노출 설정',
      },
    ],
  },
  {
    kind: 'group',
    id: 'group_classes',
    label: '수업 및 복습',
    desc: '수업 출결, 과제 및 복습 현황 관리',
    children: [
      {
        id: 'classes',
        label: '수업 & 출석 관리',
        desc: '수업 일정, 출결, 과제 배정',
      },
      {
        id: 'reviewmgr',
        label: '복습 & 과제 관리',
        desc: '복습 현황 모니터링, 특별 복습지 배정',
      },
      {
        id: 'textbookanalytics',
        label: '학생별 교재 및 학습지',
        desc: '교재 관리 · 학습지 배포/제출시점/점수 관리 · 오답 보물회수',
      },
    ],
  },
  {
    kind: 'group',
    id: 'group_exams',
    label: '테스트 및 교재관리',
    desc: '시험 출제/배정, 통합 알림 채점 및 DB 구축',
    children: [
      {
        id: 'exammgr',
        label: '테스트 출제 및 배정',
        desc: '시험지 제작·배정 및 상단 통합 알림 서술형 채점 연동',
      },
      {
        id: 'testdatamgr',
        label: '테스트자료 DB 구축',
        desc: '원천 문항 데이터 선별 및 시험 DB',
      },
      {
        id: 'textbookpubmgr',
        label: '교재 생성 및 배정',
        desc: '교재 DB 기반 맞춤·믹스 교재 생성 및 학년 무관 학생 배정',
      },
      {
        id: 'textbookdatamgr',
        label: '교재자료 DB 구축',
        desc: '원천 문항 기반 대/소단원 교재 빌딩',
      },
    ],
  },
  {
    kind: 'single',
    id: 'schedule',
    label: '일정 관리',
    desc: '학사일정 및 주요일정 포스트잇 관리',
  },
  {
    kind: 'group',
    id: 'group_content',
    label: '컨텐츠 관리',
    desc: '영상 강의 등 학습 컨텐츠 관리',
    children: [
      {
        id: 'videomgr',
        label: '인강 관리',
        desc: '유튜브 및 구글 드라이브 영상강의 등록 및 관리',
      },
    ],
  },
  {
    kind: 'single',
    id: 'monitoring',
    label: '실시간 모니터링',
    desc: '학생 실시간 활동, 이탈 및 가정학습 모니터링',
  },
  {
    kind: 'single',
    id: 'library_deep_analysis',
    label: '라이브러리 정밀 분석',
    desc: '라이브러리 문항별 정밀 분석 리포트',
  },
  {
    kind: 'single',
    id: 'notices',
    label: '공지사항',
    desc: '학원 공지사항 확인 및 관리',
  },
];

export function isValidPermissionLevel(val: unknown): val is MenuPermissionLevel {
  return val === 'none' || val === 'read' || val === 'write';
}

export function isValidTeacherMenuId(val: string): val is TeacherMenuId {
  return (ALL_TEACHER_MENU_IDS as string[]).includes(val);
}

/**
 * Sparse 권한 맵과 기본값('read')을 병합해 전체 메뉴 권한 맵 생성
 */
export function resolveTeacherPermissions(
  sparse?: SparseTeacherPermissions | null,
  isSuperAdmin: boolean = false
): TeacherMenuPermissionMap {
  const result = {} as TeacherMenuPermissionMap;
  for (const id of ALL_TEACHER_MENU_IDS) {
    if (isSuperAdmin) {
      result[id] = 'write';
    } else {
      const val = sparse?.[id];
      result[id] = isValidPermissionLevel(val) ? val : DEFAULT_TEACHER_MENU_LEVEL;
    }
  }
  return result;
}

/**
 * 기본값('read')과 다른 값만 남겨 DB 저장 크기(Egress) 최소화
 */
export function compactTeacherPermissions(
  input?: Record<string, unknown> | null
): SparseTeacherPermissions {
  const compacted: SparseTeacherPermissions = {};
  if (!input) return compacted;
  for (const id of ALL_TEACHER_MENU_IDS) {
    const val = input[id];
    if (isValidPermissionLevel(val) && val !== DEFAULT_TEACHER_MENU_LEVEL) {
      compacted[id] = val;
    }
  }
  return compacted;
}

/**
 * 하위 메뉴들의 권한이 모두 같으면 해당 값을, 하나라도 다르면 'custom' 반환
 */
export function getGroupPermissionState(
  childrenIds: TeacherMenuId[],
  map: TeacherMenuPermissionMap
): ParentPermissionState {
  if (childrenIds.length === 0) return DEFAULT_TEACHER_MENU_LEVEL;
  const first = map[childrenIds[0]] ?? DEFAULT_TEACHER_MENU_LEVEL;
  for (let i = 1; i < childrenIds.length; i++) {
    if ((map[childrenIds[i]] ?? DEFAULT_TEACHER_MENU_LEVEL) !== first) {
      return 'custom';
    }
  }
  return first;
}

export function hasReadAccess(level?: MenuPermissionLevel): boolean {
  return level === 'read' || level === 'write';
}

export function hasWriteAccess(level?: MenuPermissionLevel): boolean {
  return level === 'write';
}

/**
 * 현재 메뉴가 접근 불가일 때 이동할 첫 번째 허용 메뉴 ID 반환
 */
export function getFirstAccessibleMenuId(
  map: TeacherMenuPermissionMap
): TeacherMenuId | null {
  for (const id of ALL_TEACHER_MENU_IDS) {
    if (hasReadAccess(map[id])) {
      return id;
    }
  }
  return null;
}
