export type PreferenceType =
  | 'PREFERRED_WINDOW'
  | 'AVOID_WINDOW'
  | 'MINIMUM_GAP'
  | 'PRIORITY_CATEGORY'
  | 'KEEP_ORIGINAL_TIME'
  | 'ADDITIONAL_CONSTRAINT';

export interface PreferenceFields {
  type: PreferenceType;
  categoryId: string | null;
  daysOfWeek: number[];
  startMinute: number | null;
  endMinute: number | null;
  minimumGapMinutes: number | null;
  enabled: boolean;
  constraintText: string | null;
}

export interface PreferenceRecord extends PreferenceFields {
  id: string;
  userId: string;
  createdAt: Date;
  updatedAt: Date;
}
