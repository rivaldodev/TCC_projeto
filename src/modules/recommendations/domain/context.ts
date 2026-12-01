import type { TaskRecord } from '../../tasks/domain/task.js';
import type { PreferenceFields } from '../../preferences/domain/preference.js';

export interface ContextTask {
  id: string;
  title: string;
  categoryId: string | null;
  status: TaskRecord['status'];
  priority: TaskRecord['priority'];
  scheduledAt: string | null;
  endsAt: string | null;
  durationMinutes: number;
  deadline: string | null;
  flexibility: TaskRecord['flexibility'];
  canReschedule: boolean;
  version: number;
}

export interface RecommendationContext {
  unavailable?: { from: string; to: string }[];
  /** Interests from the user's profile; sent from prompt v4 on (DEC-060). */
  hobbies?: string[] | undefined;
  /** Validator-approved starts for affectedTaskId; sent from prompt v5 on (DEC-061). */
  candidateSlots?:
    { scheduledAt: string; inPreferredWindow: boolean }[] | undefined;
  version: 1;
  timezone: string;
  horizon: { from: string; to: string };
  affectedTaskId: string;
  tasks: ContextTask[];
  preferences: PreferenceFields[];
  additionalContext: string;
}
