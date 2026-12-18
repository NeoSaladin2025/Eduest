export interface MinorUnit {
  id: string;
  major_unit_id: string;
  name: string;
  order_index: number;
}

export interface MajorUnit {
  id: string;
  textbook_id: string;
  name: string;
  order_index: number;
  minor_units: MinorUnit[];
}

/**
 * 재귀형 단원 계층 노드 (1겹: 대단원, 2겹: 대>중, 3겹: 대>중>소, 4겹+: 세부단원)
 */
export interface TextbookUnit {
  id: string;
  textbook_id: string;
  parent_id: string | null;
  name: string;
  /** 1=대단원, 2=중단원, 3=소단원, 4+=세부단원 */
  depth: number;
  /** 계층 번호 문자열 (예: "1", "1.1", "1.1.1", "1.1.1.1") */
  code: string;
  order_index: number;
  /** 원천 드라이브 폴더 ID (증분 업서트 매칭용, 선택) */
  source_folder_id?: string | null;
  children: TextbookUnit[];
  /** API 집계 시 포함되는 문항 수 */
  directItemCount?: number;
  totalItemCount?: number;
}

export interface Textbook {
  id: string;
  name: string;
  grade: string;
  description?: string;
  color_theme?: string;
  /** N단계 단원 트리 (신규 표준) */
  units?: TextbookUnit[];
  /** 생성 방식 메타데이터 */
  build_mode?: 'manual' | 'auto';
  source_root_folder_id?: string | null;
  source_root_folder_name?: string | null;
  max_depth?: number;
  /** 하위 호환용 2단계 단원 구조 */
  major_units: MajorUnit[];
  created_at: string;
  updated_at: string;
}

export interface TextbookItem {
  id: string;
  textbook_id: string;
  /** N단계 트리에서 실제 소속된 단원 ID (depth 1~4+ 모두 가능) */
  unit_id?: string | null;
  /** 계층 번호 캐시 (예: "1.1.1") */
  unit_code?: string | null;
  /** 하위 호환용 대/소단원 ID */
  major_unit_id: string;
  minor_unit_id: string;
  grade: string;
  drive_id: string;
  name: string;
  display_name?: string | null;
  folder_name?: string | null;
  folder_path?: string | null;
  folder_id?: string | null;
  question_number?: number | null;
  question_image_drive_id?: string | null;
  order_index: number;
  added_at: string;
}
