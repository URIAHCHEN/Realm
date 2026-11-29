import { attendanceKind, hasQuizScores, isTransferIn, isTransferRecord, type QuizConfig } from '@/lib/attendance';
import type { Class, StudentRecord } from '@/types';

type RecordsByName = ReadonlyMap<string, StudentRecord[]>;
type ConfigAtLesson = (lesson: number) => QuizConfig | undefined;

export function hasLessonEntry(record: StudentRecord): boolean {
  return !!(record.attendance || record.classPerformance || record.homeworkStatus || record.listeningStatus
    || record.note || record.adjustReason || hasQuizScores(record.scores)
    || Object.values(record.customValues || {}).some(value => String(value ?? '').trim() !== ''));
}

export function recordsByStudent(records: StudentRecord[]): RecordsByName {
  const byName = new Map<string, StudentRecord[]>();
  for (const record of records) {
    const rows = byName.get(record.studentName);
    if (rows) rows.push(record);
    else byName.set(record.studentName, [record]);
  }
  return byName;
}

// 旧学情表曾把临时调入也加入正式名单。按有内容的记录判断，季节继承生成的空行不算依据。
export function enrolledStudents(cls: Class, byName = recordsByStudent(cls.records), getConfig?: ConfigAtLesson): string[] {
  return cls.students.filter(name => {
    if (cls.studentLeaveLesson?.[name] != null) return false;
    if (cls.studentConfirmedEnrollment?.[name]) return true;
    const evidence = (byName.get(name) || []).filter(hasLessonEntry);
    if (evidence.some(row => !isTransferRecord(row))) return true;
    const visits = evidence.filter(row => isTransferIn(row, getConfig?.(row.lessonNumber) ?? cls.lessonConfigs?.[row.lessonNumber] ?? cls.lessonConfigs?.[row.lessonNumber - 1]));
    if (!visits.length) return true;
    const firstVisit = Math.min(...visits.map(row => row.lessonNumber));
    const joined = cls.studentJoinLesson?.[name];
    return joined != null && joined < firstVisit;
  });
}

export function rosterForLesson(cls: Class, lesson: number, getConfig?: ConfigAtLesson) {
  const byName = recordsByStudent(cls.records);
  const enrolled = enrolledStudents(cls, byName, getConfig).filter(name => {
    const regularRows = (byName.get(name) || []).filter(row => !isTransferRecord(row));
    const first = Math.min(...regularRows.map(row => row.lessonNumber));
    const startsAt = cls.studentJoinLesson?.[name] ?? (Number.isFinite(first) ? first : 0);
    return lesson >= startsAt;
  });

  // 当课实到的临时调课学员和正式转出前的历史记录仍可查看和编辑。
  const recorded = cls.records.filter(row => row.lessonNumber === lesson
    && (isTransferRecord(row) || (hasLessonEntry(row) && lesson < (cls.studentLeaveLesson?.[row.studentName] ?? Infinity))));
  const students = [...new Set([...enrolled, ...recorded.map(row => row.studentName)])];
  const eligibleForLeaving = enrolled.filter(name => {
    const latest = (byName.get(name) || []).reduce<StudentRecord | undefined>((prior, row) => (
      row.lessonNumber <= lesson && hasLessonEntry(row) && (!prior || prior.lessonNumber <= row.lessonNumber) ? row : prior
    ), undefined);
    return !latest || !isTransferRecord(latest);
  });
  const missing = eligibleForLeaving.filter(name =>
    !(byName.get(name) || []).some(row => row.lessonNumber === lesson && hasLessonEntry(row)));
  return { students, enrolled, eligibleForLeaving, missing, hasEntries: recorded.length > 0 };
}

export function repeatedTransferIns(cls: Class, lesson: number, getConfig: ConfigAtLesson) {
  const byName = recordsByStudent(cls.records);
  const enrolled = new Set(enrolledStudents(cls, byName, getConfig));
  return Array.from(byName).flatMap(([name, rows]) => {
    if (enrolled.has(name) || cls.studentLeaveLesson?.[name] != null) return [];
    const lessons = [...new Set(rows.filter(row => row.lessonNumber <= lesson
      && isTransferIn(row, getConfig(row.lessonNumber))).map(row => row.lessonNumber))].sort((a, b) => a - b);
    return lessons.length >= 2 ? [{ name, lessons }] : [];
  });
}

function rosterEntry(cls: Class, name: string) {
  return {
    enrolled: cls.students.includes(name),
    joined: cls.studentJoinLesson?.[name],
    left: cls.studentLeaveLesson?.[name],
    confirmed: cls.studentConfirmedEnrollment?.[name],
  };
}

type RosterEntry = ReturnType<typeof rosterEntry>;
export type RosterChange = { classId: string; before: RosterEntry; after: RosterEntry };
type Classes = Record<string, Class>;

export function nextEnrollmentLesson(cls: Class): number {
  return Math.max(0, ...cls.records.filter(hasLessonEntry).map(row => row.lessonNumber)) + 1;
}

export function planStudentTransfer(
  classes: Classes,
  name: string,
  fromId: string,
  toId: string | null,
  getConfig?: (cls: Class, lesson: number) => QuizConfig | undefined,
): RosterChange[] {
  const from = classes[fromId];
  const to = toId ? classes[toId] : undefined;
  if (!from || !enrolledStudents(from, undefined, lesson => getConfig?.(from, lesson)).includes(name)
    || fromId === toId || (toId && !to)) return [];
  const source = rosterEntry(from, name);
  const changes: RosterChange[] = [{
    classId: fromId, before: source,
    after: { ...source, enrolled: false, left: Math.max(nextEnrollmentLesson(from), source.joined ?? 1) },
  }];
  if (to) {
    const target = rosterEntry(to, name);
    const alreadyEnrolled = enrolledStudents(to, undefined, lesson => getConfig?.(to, lesson)).includes(name);
    if (!alreadyEnrolled) {
      changes.push({
        classId: to.id, before: target,
        after: { enrolled: true, joined: nextEnrollmentLesson(to), left: undefined, confirmed: true },
      });
    }
  }
  return changes;
}

export function applyRosterChanges(classes: Classes, name: string, changes: RosterChange[], undo = false): Classes {
  if (!changes.length || changes.some(change => {
    const cls = classes[change.classId];
    if (!cls) return true;
    const expected = undo ? change.after : change.before;
    const current = rosterEntry(cls, name);
    return current.enrolled !== expected.enrolled || current.joined !== expected.joined
      || current.left !== expected.left || current.confirmed !== expected.confirmed;
  })) return classes;

  const next = { ...classes };
  for (const change of changes) {
    const cls = classes[change.classId];
    const entry = undo ? change.before : change.after;
    const update = <T,>(map: Record<string, T> | undefined, value: T | undefined) => {
      const result = { ...map };
      if (value === undefined) delete result[name];
      else result[name] = value;
      return result;
    };
    next[change.classId] = {
      ...cls,
      students: entry.enrolled
        ? (cls.students.includes(name) ? cls.students : [...cls.students, name])
        : cls.students.filter(student => student !== name),
      studentJoinLesson: update(cls.studentJoinLesson, entry.joined),
      studentLeaveLesson: update(cls.studentLeaveLesson, entry.left),
      studentConfirmedEnrollment: update(cls.studentConfirmedEnrollment, entry.confirmed),
    };
  }
  return next;
}

export function shouldJoinOnImport(attendance?: string): boolean {
  return attendanceKind(attendance) !== 'transfer';
}
