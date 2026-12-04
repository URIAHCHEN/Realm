import type { StudentRecord, LessonConfig } from '@/types';
import { attendanceKind, isAbsentRecord } from '@/lib/attendance';
import { focusedPractice, getRandomFeedback, getTrajectoryFeedback } from '@/lib/reportFeedback';

export interface CondensedAdviceStats {
  avgQuestionTypeScores: { id: string; name: string; avgScore: number; fullScore: number }[];
  homeworkStats: { excellent: number; good: number; average: number; poor: number };
  learningTrajectory: { lesson: number; score: number; correctRate: number; listeningScore: number }[];
}

export function buildCondensedAdvice(
  nickname: string,
  studentRecords: StudentRecord[],
  stats: CondensedAdviceStats | null,
  _lessonConfigs: Record<string, LessonConfig>,
): string {
  if (!stats || !studentRecords.length) return '';
  const measured = stats.learningTrajectory.filter(row => Number.isFinite(row.correctRate)).sort((a, b) => a.lesson - b.lesson);
  const rates = measured.map(row => row.correctRate);
  const average = rates.length ? Math.round(rates.reduce((sum, value) => sum + value, 0) / rates.length * 10) / 10 : 0;
  const lead = rates.length === 1
    ? `第${measured[0].lesson}课的小测得分率是 ${average}%。`
    : rates.length > 1 ? getRandomFeedback([
      `这阶段 ${rates.length} 次小测，平均得分率 ${average}%。`,
      `把 ${rates.length} 次小测放在一起看，平均得分率是 ${average}%。`,
      `目前记录了 ${rates.length} 次小测，得分率平均为 ${average}%。`,
    ], nickname) : '';
  const focus = stats.avgQuestionTypeScores
    .filter(row => row.fullScore > 0 && Number.isFinite(row.avgScore) && row.avgScore < row.fullScore * .85)
    .sort((a, b) => a.avgScore / a.fullScore - b.avgScore / b.fullScore)[0];
  const practice = focus
    ? `${focus.name}先订正一题。${focusedPractice(focus.name, nickname)}`
    : '';
  const attendance = studentRecords.map(row => attendanceKind(row.attendance));
  const missed = attendance.filter(kind => kind === 'absent' || kind === 'leave').length;
  const homework = stats.homeworkStats;
  const listening = studentRecords.filter(row => !isAbsentRecord(row) && row.listeningStatus === '具体分数' && Number.isFinite(row.listeningScore));
  const meanListening = listening.length ? listening.reduce((sum, row) => sum + row.listeningScore, 0) / listening.length : 0;
  const status = missed >= 2 ? `有 ${missed} 课缺席或请假，先补最近一课的笔记和例题。`
    : homework.poor >= 2 ? `有 ${homework.poor} 次课堂练习需要跟进，先把最近一份补齐并订正。`
    : listening.length >= 2 && meanListening < 70 ? '复做最近一次课后任务，完成后对照原题检查错处。'
    : '';
  const trajectory = lead && !status && !practice ? getTrajectoryFeedback(rates) : '';
  const content = [lead, practice, status || trajectory].join('');
  return content ? `${nickname}，${content}` : '';
}
