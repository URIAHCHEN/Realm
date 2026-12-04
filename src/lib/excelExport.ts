import { downloadBlob } from '@/lib/fileExport';
import type { AppConfig, Class, SchoolScore, StudentRecord } from '@/types';
import { isAbsentRecord, isQuizAssessed, isRecordedQuiz, isTransferRecord, transferDisplayLabel, type QuizConfig } from '@/lib/attendance';
import { enrolledStudents } from '@/lib/classRoster';
import type * as XLSXTypes from 'xlsx';

// xlsx 体积较大（约 424KB），仅在用户实际导出 Excel 时才需要。
// 改为动态 import：首屏不加载 vendor-xlsx chunk，点击导出时按需拉取。
// 对外接口由同步改为 async，功能与输出结果保持一致。
async function loadXLSX(): Promise<typeof XLSXTypes> {
  return import('xlsx');
}

interface ExportData {
  appConfig: AppConfig;
  classes: { [key: string]: Class };
  nicknames: { [classId: string]: { [studentName: string]: string } };
  schoolScores: { [studentName: string]: SchoolScore[] };
}

// 导出所有数据为Excel
export async function exportToExcel(data: ExportData, _className: string): Promise<{ workbook: XLSXTypes.WorkBook; filename: string }> {
  const XLSX = await loadXLSX();
  const { classes, nicknames, schoolScores } = data;
  const workbook = XLSX.utils.book_new();

  // 1. 班级学生表
  // 工作表名：Excel 上限 31 字符，且同一工作簿内不可重名（同名班级 / 超长班名会直接抛错）
  const usedSheetNames = new Set<string>();
  const sheetName = (raw: string): string => {
    // Excel 工作表名非法字符：\ / ? * [ ] :
    const cleaned = raw.replace(/[\\/?*[\]:]/g, '').trim() || 'Sheet';
    const base = cleaned.slice(0, 27);
    let name = base;
    let i = 2;
    while (usedSheetNames.has(name)) {
      name = `${base.slice(0, 25)}(${i})`;
      i += 1;
    }
    usedSheetNames.add(name);
    return name;
  };

  Object.values(classes).forEach(cls => {
    const configAt = (lesson: number) => cls.lessonConfigs?.[lesson] ?? cls.lessonConfigs?.[lesson - 1];
    const studentsData = enrolledStudents(cls, undefined, configAt).map((student, index) => ({
      '序号': index + 1,
      '学生姓名': student,
      '昵称': nicknames[cls.id]?.[student] || student,
      '班级': cls.name
    }));

    const studentsSheet = XLSX.utils.json_to_sheet(studentsData);
    XLSX.utils.book_append_sheet(workbook, studentsSheet, sheetName(`${cls.name}-学生名单`));

    // 2. 学情记录表
    const allLessons = [...new Set(cls.records.map(r => r.lessonNumber))].sort((a, b) => a - b);

    allLessons.forEach(lessonNum => {
      const lessonRecords = cls.records.filter(r => r.lessonNumber === lessonNum);
      const lessonConfig = configAt(lessonNum);

      if (lessonRecords.length === 0) return;

      const questionTypes = lessonConfig?.questionTypes || [];
      const customFields = lessonConfig?.customFields || [];

      const recordsData = lessonRecords.map((record, index) => {
        const row: Record<string, string | number> = {
          '序号': index + 1,
          '学生姓名': record.studentName,
          '昵称': nicknames[cls.id]?.[record.studentName] || record.studentName,
          '课次': `第${record.lessonNumber}课`,
          '学习轨迹': record.seasons.join(''),
          '考勤': isTransferRecord(record) ? transferDisplayLabel(record, lessonConfig) : record.attendance,
          '课堂表现': record.classPerformance || '',
          '书面作业': record.homeworkStatus,
          '课后任务': record.listeningStatus === '具体分数' ? `${record.listeningScore}分` : record.listeningStatus,
        };

        return { ...row, ...gradeCells(record, { questionTypes, customFields }) };
      });

      const recordsSheet = XLSX.utils.json_to_sheet(recordsData);
      XLSX.utils.book_append_sheet(workbook, recordsSheet, sheetName(`${cls.name}-第${lessonNum}课`));
    });
  });

  // 3. 校内成绩表
  const allSchoolScores: Array<Record<string, string | number | undefined>> = [];
  Object.entries(schoolScores).forEach(([studentName, scores]) => {
    scores.forEach(score => {
      allSchoolScores.push({
        '学生姓名': studentName,
        '考试名称': score.examName,
        '日期': score.date,
        '校区': score.campus,
        '年级': score.grade,
        '科目': score.subject,
        '班型': score.classType,
        '教师': score.teacherName,
        '学年': score.fiscalYear,
        '学期': score.quarter,
        '分数': score.score,
        '总分': score.totalScore,
        '折算分': score.convertedScore,
        '班级排名': score.classRank,
        '年级排名': score.gradeRank,
        '学校': score.school,
        '备注': score.note
      });
    });
  });

  if (allSchoolScores.length > 0) {
    const schoolSheet = XLSX.utils.json_to_sheet(allSchoolScores);
    XLSX.utils.book_append_sheet(workbook, schoolSheet, '校内成绩');
  }

  const filename = `LynnsRealm_数据备份_${new Date().toISOString().split('T')[0]}.xlsx`;

  return { workbook, filename };
}

// 下载Excel文件
export async function downloadExcel(workbook: XLSXTypes.WorkBook, filename: string) {
  const XLSX = await loadXLSX();
  const bytes: ArrayBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array', compression: true });
  downloadBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename);
}

// 导出单个课次数据为Excel
export async function exportLessonToExcel(
  records: Array<Record<string, string | number>>,
  _className: string,
  lessonNumber: number
): Promise<XLSXTypes.WorkBook> {
  const XLSX = await loadXLSX();
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet(records);
  XLSX.utils.book_append_sheet(workbook, sheet, `第${lessonNumber}课`);
  return workbook;
}

// 导出当前课次名单 Excel（学情记录表用）
export async function exportClassRosterToExcel(args: {
  className: string;
  lessonNumber: number;
  enrolledStudents: string[];
  students: string[];
  records: StudentRecord[];
  nicknames: Record<string, string>;
  config: QuizConfig;
}): Promise<XLSXTypes.WorkBook> {
  const XLSX = await loadXLSX();
  const { lessonNumber, students, records, nicknames, config } = args;
  const workbook = XLSX.utils.book_new();

  // Sheet 1：班级学员名单
  const roster = args.enrolledStudents.map((name, i) => ({
    '序号': i + 1,
    '学生姓名': name,
    '昵称': nicknames[name] || name
  }));
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(roster), '班级名单');

  // Sheet 2：学情记录
  const recordByName = new Map(records.map(r => [r.studentName, r]));
  const rows = students.map((name, i) => {
    const r = recordByName.get(name);
    const row: Record<string, string | number> = {
      '序号': i + 1,
      '学生姓名': name,
      '昵称': nicknames[name] || name
    };
    if (r) {
      row['学习轨迹'] = (r.seasons || []).join('');
      row['考勤'] = isTransferRecord(r) ? transferDisplayLabel(r, config) : r.attendance || '';
      row['课堂表现'] = r.classPerformance || '';
      row['书面作业'] = r.homeworkStatus || '';
      row['课后任务'] = r.listeningStatus === '具体分数' ? `${r.listeningScore ?? 0}分` : (r.listeningStatus || '');
      Object.assign(row, gradeCells(r, config));
    }
    return row;
  });
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), `第${lessonNumber}课学情`);

  return workbook;
}

function gradeCells(record: StudentRecord, config: QuizConfig): Record<string, string | number> {
  const assessed = isQuizAssessed(record, config);
  const recorded = isRecordedQuiz(record, config);
  const cells: Record<string, string | number> = {};
  for (const question of config.questionTypes) {
    cells[question.name] = assessed || (question.excludeFromTotal && !isAbsentRecord(record))
      ? record.scores?.[question.id] ?? '' : '';
  }
  for (const field of config.customFields || []) {
    cells[field.name] = field.kind === 'number' && field.includeInTotal && !assessed
      ? '' : record.customValues?.[field.id] ?? '';
  }
  cells['总分'] = recorded ? record.totalScore : '';
  cells['正确率'] = recorded ? `${record.correctRate}%` : '';
  cells['排名'] = recorded && record.rank > 0 ? `第${record.rank}名` : '';
  return cells;
}
