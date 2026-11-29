/**
 * Data shapes for the visual dashboards. Charts are pure functions of these types; `src/lib/insights.ts`
 * produces them. Everything here is staff-only data (admin: everything; supervisor: own groups).
 */

/**
 * State of one student's work on one assignment:
 * - passed:   staff marked it as passed;
 * - reviewed: staff answered the latest attempt, not passed yet (the student is expected to improve it);
 * - pending:  the latest attempt waits for staff;
 * - missing:  the deadline has passed and nothing was uploaded;
 * - upcoming: nothing uploaded yet and the deadline is still ahead.
 */
export type WorkStatus = 'passed' | 'reviewed' | 'pending' | 'missing' | 'upcoming';

/** How many student-assignment pairs are in each state. `total` is the sum of the five. */
export type StatusCounts = Record<WorkStatus, number> & { total: number };

/**
 * A slice of the data (a course, a group, an assignment or a student) with its status split.
 * `passRate` is the headline number used everywhere: passed / (total - upcoming) as 0..100,
 * i.e. "of the work that is due or already started, how much is passed". null when that base is 0.
 */
export type Breakdown = {
  key: string;
  label: string;
  sublabel?: string;
  counts: StatusCounts;
  /** Distinct students in the slice. */
  students: number;
  passRate: number | null;
};

export type CourseBreakdown = Breakdown & { courseId: string; groups: number; assignments: number };
export type GroupBreakdown = Breakdown & { groupId: string; courseId: string; courseTitle: string };
export type AssignmentBreakdown = Breakdown & {
  assignmentId: string;
  courseId: string;
  dueAt: Date;
  /** The deadline has passed. */
  isDue: boolean;
  /** Mean number of attempts passed work needed (attempts uploaded up to the pass), null when nothing is passed. */
  avgAttemptsToPass: number | null;
};
export type StudentBreakdown = Breakdown & { studentId: string; courseId: string; groupId: string; groupName: string };

/** One cell of the progress map: one student × one assignment. */
export type MapCell = {
  status: WorkStatus;
  attempts: number;
  /** The first attempt arrived after the deadline. */
  isLate: boolean;
  /** Staff closed participation and the work is not passed. */
  closed: boolean;
  /** Thread id to link to; null when the student has not uploaded anything. */
  submissionId: string | null;
};

/** Students × assignments of one group (or any slice of ONE course). Assignments are ordered by deadline. */
export type ProgressMapData = {
  assignments: { id: string; title: string; dueAt: Date; isDue: boolean }[];
  rows: {
    studentId: string;
    studentName: string;
    /** Same length and order as `assignments`. */
    cells: MapCell[];
    counts: StatusCounts;
    passRate: number | null;
  }[];
};

/** Activity of one calendar day in the app time zone. Series are zero-filled and ordered oldest → newest. */
export type DayActivity = {
  /** 'YYYY-MM-DD' */
  day: string;
  /** Attempts uploaded by students. */
  attempts: number;
  /** Staff answers: notes to the student and passes (internal notes are not counted). */
  responses: number;
};

/** Cumulative progress up to the end of one calendar day (app time zone), oldest → newest. */
export type TrajectoryPoint = {
  /** 'YYYY-MM-DD' */
  day: string;
  /** Student-assignment pairs whose deadline has passed by this day. */
  due: number;
  /** Pairs with at least one attempt by this day. */
  submitted: number;
  /** Pairs passed by this day (only work that is passed now). */
  passed: number;
};

/** How fast staff answer: time from an attempt to the first answer given on it. */
export type ResponseStats = {
  /** Attempts that received an answer in the window. */
  answered: number;
  /** Median hours to the first answer; null when nothing was answered. */
  medianHours: number | null;
};

export type ResponseTimes = {
  /** Window in days used for `current` (and for `previous`, the window just before it). */
  windowDays: number;
  current: ResponseStats;
  previous: ResponseStats;
  /** Keyed by group id (current window). */
  byGroup: Record<string, ResponseStats>;
  /** Keyed by the id of the staff member who answered (current window). */
  byResponder: Record<string, ResponseStats & { name: string }>;
};

/** A bar of a small distribution chart. */
export type Bucket = { key: string; label: string; count: number };

/** Work waiting for review, split by how long it has waited. */
export type PendingAging = {
  /** Always four buckets, youngest first: under 1 day, 1–2 days, 3–6 days, 7+ days. */
  buckets: Bucket[];
  total: number;
  /** Hours the oldest waiting attempt has waited; null when nothing waits. */
  oldestHours: number | null;
};

/** A count over the latest `span` days compared with the `span` days before; `changePct` is null when `previous` is 0. */
export type Trend = { current: number; previous: number; changePct: number | null };

/** One line of the "latest activity" feed. */
export type ActivityItem = {
  id: string;
  at: Date;
  kind: 'attempt' | 'feedback' | 'internal' | 'passed' | 'unpassed' | 'closed' | 'opened';
  studentId: string;
  studentName: string;
  /** Staff member for staff actions; null for attempts. */
  actorName: string | null;
  assignmentTitle: string;
  groupName: string;
  /** Course of the group: group names repeat across courses. */
  courseTitle: string;
  /** Thread to link to. */
  submissionId: string;
  /** Number of the attempt for kind 'attempt'; null otherwise. */
  attemptNumber: number | null;
};
