import { TextbookUnit } from './textbookTypes';

export interface PublishedTextbookSourceRef {
  id: string;
  name: string;
  grade: string;
}

export interface PublishedTextbookItem {
  id: string;
  published_textbook_id: string;
  unit_id: string;
  unit_code?: string | null;
  drive_id: string;
  name: string;
  display_name?: string | null;
  question_number?: number | null;
  question_image_drive_id?: string | null;
  folder_name?: string | null;
  folder_path?: string | null;
  source_book_id?: string | null;
  source_book_name?: string | null;
  source_unit_name?: string | null;
  order_index: number;
}

export type PublishedTextbookMode = 'full' | 'selective' | 'mixed';

export interface PublishedTextbook {
  id: string;
  title: string;
  description?: string;
  /** 참고용 학년 표기 (학생 배정은 학년 무관) */
  grade_tag: string;
  publish_mode: PublishedTextbookMode;
  source_books: PublishedTextbookSourceRef[];
  units: TextbookUnit[];
  items: PublishedTextbookItem[];
  unit_count?: number;
  item_count?: number;
  max_depth: number;
  created_at: string;
  updated_at: string;
}

export interface TextbookAssignment {
  id: string;
  published_textbook_id: string;
  student_id: string;
  student_name: string;
  student_grade: string;
  assigned_by?: string;
  assigned_at: string;
  note?: string;
}

export interface SimpleStudentOption {
  id: string;
  name: string;
  grade: string;
}

export type MasteryTier = 'master' | 'verifying' | 'caution' | 'weak' | 'unsolved';

export interface LedgerSolveEventClient {
  event_id: string;
  source: 'test' | 'worksheet' | 'descriptive_grade';
  source_title: string;
  drive_id: string;
  canonical_key: string;
  is_correct: boolean;
  solved_at: string;
}

export interface StudentQuestionStatClient {
  canonical_key: string;
  correct_count: number;
  wrong_count: number;
  last_is_correct: boolean | null;
  last_solved_at: string | null;
  recent_events: LedgerSolveEventClient[];
  recent_events_loaded?: boolean;
}

export interface TeacherWorksheetSummary {
  id: string;
  title: string;
  grade: string;
  duration_min: number;
  question_count: number;
  created_at: string;
  updated_at: string;
  is_wrong_review?: boolean;
  is_treasure_hunt?: boolean;
  paper_category: 'worksheet';
  parent_exam_id?: string | null;
  wrong_round?: number | null;
  base_exam_title?: string | null;
  is_twin_variant?: boolean | null;
  filter_chip_ids: string[];
  treasure_config?: any;
  is_submitted: boolean;
  submission: {
    submitted_at: string;
    score: number;
    correct_count: number;
    total_questions: number;
    has_pending_review: boolean;
    pending_count: number;
    current_round: number;
    completed_rounds: number;
    round_history: any[];
  } | null;
}

