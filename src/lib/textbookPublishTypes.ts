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
