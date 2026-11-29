// 考勤口径统一：请假/缺勤学员不参与总分与平均分统计
// 说明：使用「关键词包含」匹配而非全等，兼容自定义考勤选项与附带 emoji 的选项（如"准时👍"、"缺勤😷"）
import type { StudentRecord, LessonConfig } from '@/types';

export type QuizConfig = Pick<LessonConfig, 'questionTypes' | 'customFields'>;

export type AttendanceKind = 'onTime' | 'late' | 'absent' | 'leave' | 'transfer' | 'unknown';

/** 去掉 emoji / 符号 / 空白，仅保留中英文与数字后再做关键词判断 */
export function normalizeAttendance(att: string | undefined | null): string {
  return (att || '').replace(/[^\p{Script=Han}A-Za-z0-9]/gu, '');
}

/** 考勤归类：准时/按时→onTime，迟到→late，缺勤→absent，请假→leave，调课→transfer */
export function attendanceKind(att: string | undefined | null): AttendanceKind {
  const s = normalizeAttendance(att);
  if (!s) return 'unknown';
  // 「未到校/无故缺勤」这类含「未/缺」的自定义项按缺勤处理
  if (s.includes('调课') || /调入|调出/.test(s)) return 'transfer';
  if (s.includes('迟到')) return 'late';
  // 「假」单独判断：病假/事假/公假/丧假 都不含"请假"三个字，
  // 只匹配"请假"会让这些学生被当成到课，进而照常生成成绩分析（用户反馈的问题）
  if (s.includes('请假') || s.includes('病假') || s.includes('事假') || s.includes('公假') || s.includes('假')) return 'leave';
  if (s.includes('缺勤') || s.includes('缺课') || s.includes('缺席') || s.includes('缺考') || s.includes('旷课')
    || s.includes('未到校') || s.includes('未出勤') || s.includes('没来') || s.includes('未到')) return 'absent';
  if (s.includes('准时') || s.includes('按时') || s.includes('出勤') || s.includes('到课') || s.includes('全勤')) return 'onTime';
  return 'unknown';
}

/** 是否视为出勤（按时/迟到都算到场）；调课/请假/缺勤不算 */
export function isPresentAttendance(att: string | undefined | null): boolean {
  const k = attendanceKind(att);
  return k === 'onTime' || k === 'late';
}

/** 出勤率（%）：(按时+迟到) / 总记录；调课记录不计入分母 */
export function attendanceRateOf(attList: (string | undefined | null)[]): number {
  const kinds = attList.map(attendanceKind);
  const denom = kinds.filter(k => k !== 'transfer' && k !== 'unknown').length;
  if (denom === 0) return 0;
  const present = kinds.filter(k => k === 'onTime' || k === 'late').length;
  return Math.round(present / denom * 100);
}

/**
 * 请假 / 缺勤：本次课完全评估（小测、作业、口头全部不统计，界面整行显示 -）。
 */
export function isAbsentRecord(r: StudentRecord): boolean {
  const k = attendanceKind(r.attendance);
  return k === 'absent' || k === 'leave';
}

/** 调课：到别的时间段上课；本次课的小测不评估，但考勤/作业/口头照常记录与统计 */
export function isTransferRecord(r: StudentRecord): boolean {
  return attendanceKind(r.attendance) === 'transfer';
}

/**
 * 「有小测数据」= 至少一个题型分是有效数字（含 0）。
 * 用于区分调课＝调入/调出（2026-10-16 用户口径）：
 *  · 考勤=调课 且 有小测数据 → **调入**（从别班调进来／本班补测）→ 分数正常登记、参与各类统计
 *  · 考勤=调课 且 无小测数据 → **调出**（到别的时间段上课，成绩以原班级为准）→ 本课小测不评
 */
export function hasQuizScores(scores: { [key: string]: unknown } | undefined | null): boolean {
  if (!scores) return false;
  return Object.values(scores).some(v => {
    if (v === undefined || v === null) return false;
    const str = String(v).trim();
    if (str === '') return false;
    return Number.isFinite(Number(str));
  });
}

/** 本课是否登记了任一计分输入：题型分或计入总分的数值自定义列，真实 0 分也算。 */
export function hasLessonQuizInput(
  scores: StudentRecord['scores'] | undefined,
  customValues: StudentRecord['customValues'] | undefined,
  config?: QuizConfig,
): boolean {
  const questionTypes = config?.questionTypes?.filter(qt => !qt.excludeFromTotal);
  const hasQuestionScore = questionTypes
    ? questionTypes.some(qt => {
      const value = scores?.[qt.id];
      return value !== undefined && value !== null && String(value).trim() !== '' && Number.isFinite(Number(value));
    })
    : hasQuizScores(scores);
  const hasCustomScore = (config?.customFields || []).some(cf => {
    if (cf.kind !== 'number' || !cf.includeInTotal) return false;
    const value = customValues?.[cf.id];
    return value !== undefined && value !== null && String(value).trim() !== '' && Number.isFinite(Number(value));
  });
  return hasQuestionScore || hasCustomScore;
}

/** 明确选了调入或调出时，以老师登记为准。旧「调课」记录仍按本课小测输入推断。 */
export function transferDirection(r: Pick<StudentRecord, 'attendance' | 'scores' | 'customValues'>, config?: QuizConfig): 'in' | 'out' | undefined {
  if (attendanceKind(r.attendance) !== 'transfer') return;
  const text = normalizeAttendance(r.attendance);
  if (text.includes('调出')) return 'out';
  if (text.includes('调入')) return 'in';
  return hasLessonQuizInput(r.scores, r.customValues, config) ? 'in' : 'out';
}

export function isTransferIn(r: StudentRecord, config?: QuizConfig): boolean {
  return transferDirection(r, config) === 'in';
}

export const TRANSFER_IN_LABEL = '调入 ↩️';
export const TRANSFER_OUT_LABEL = '调出 ➡️';
export function transferDisplayLabel(r: StudentRecord, config?: QuizConfig): string {
  return isTransferIn(r, config) ? TRANSFER_IN_LABEL : TRANSFER_OUT_LABEL;
}

/** 调出和请假缺勤排除小测，调入可录分。调课的作业、口语照常记录。 */
export function isQuizAssessed(r: StudentRecord, config?: QuizConfig): boolean {
  return !isAbsentRecord(r) && transferDirection(r, config) !== 'out';
}

/** 已录入计分项才进入小测统计，明确登记的 0 分有效。 */
export function isRecordedQuiz(record: StudentRecord, config?: QuizConfig): boolean {
  return isQuizAssessed(record, config) && hasLessonQuizInput(record.scores, record.customValues, config);
}
