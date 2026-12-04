import { ClassImageExport } from '@/components/report/ClassImageExport';
import { StudentAnalysis } from '@/components/StudentAnalysis';
import { csvRow, downloadText } from '@/lib/fileExport';
import { downloadImage } from '@/lib/imageExport';
import { studentTrendMarkup } from '@/lib/trendExport';
import { hasLessonEntry } from '@/lib/classRoster';
import { schoolRankLabel } from '@/lib/scoreIntake';
import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import {Card, CardContent, } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { } from '@/components/ReportCustomFields';
import { 
  User,
  PieChart as FileText,
  Users,
  FileSpreadsheet,
  Image as ImageIcon,
  } from 'lucide-react';
import type { StudentRecord, LessonConfig, SchoolScore, OralRatingConfig } from '@/types';
import { isReportAssessed } from '@/lib/reportStats';
import { getLessonFullScore } from '@/lib/lessonFullScore';
import { buildOralRatings, oralDistribution, oralKey, type OralRating } from '@/lib/oralRating';
import { } from '@/lib/optionTone';
import { computeStudentReportStats, computeClassReportStats } from '@/lib/reportStats';
import { aggregateByCategory, categoryColor, categoryOf, KNOWN_CATEGORIES } from '@/lib/qtCategories';
import { } from '@/components/ui/checkbox';
import { } from '@/components/ui/label';

interface StudentReportProps {
  students: string[];
  enrolledStudents: string[];
  currentClassId: string;
  getLessonConfig: (lesson: number) => LessonConfig;
  captureFor?: string;
  records: StudentRecord[];
  schoolScores: { [studentName: string]: SchoolScore[] };
  lessonConfigs: { [lessonNumber: string]: LessonConfig };
  getNickname: (name: string) => string;
  currentClassName: string;
  /** 口语等附加项的档位判定配置；缺省用默认档位（见 lib/oralRating） */
  oralRating?: OralRatingConfig;
  /** 题型大类归类的人工覆盖（报告按大类统计；规则命不中的由登记人手动指定） */
  qtCategoryOverrides?: Record<string, string>;
}


/** 汇总各课次配置里出现过的选项（保序去重）——用于动态生成「出勤/作业概况」维度 */
function collectOptions(configs: { [lesson: string]: LessonConfig }, key: 'attendanceOptions' | 'homeworkOptions' | 'listeningOptions' | 'classPerformanceOptions'): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  Object.keys(configs)
    .sort((a, b) => Number(a) - Number(b))
    .forEach(k => (configs[k]?.[key] || []).forEach(opt => { if (!seen.has(opt)) { seen.add(opt); out.push(opt); } }));
  return out;
}

import { PersonalReportView as PersonalReport, ClassReportView as ClassReport } from '@/components/report/ReportViews';

// 报告配色统一走 lib/qtCategories.categoryColor：
// 旧的一套灰调色板会与趋势图/条形图里的板块颜色对不上，同一个"语法"在两处是两种蓝。

export function StudentReport(props: StudentReportProps) {
  const {
    students, enrolledStudents, records, schoolScores, lessonConfigs, getNickname,
    currentClassName, currentClassId, getLessonConfig, oralRating, qtCategoryOverrides, captureFor,
  } = props;
  const [reportMode, setReportMode] = useState<'personal' | 'class'>('personal');
  const [studentSelection, setSelectedStudent] = useState<string>(students[0] || '');
  const selectedStudent = captureFor ?? studentSelection;
  // 切换班级后，旧班级的学生名可能已不在名单里 —— 否则个人报告恒显示"暂无学习记录"
  useEffect(() => {
    if (!captureFor && students.length && !students.includes(selectedStudent)) setSelectedStudent(students[0] || '');
  }, [students, selectedStudent, captureFor]);
  const [selectedLesson, setSelectedLesson] = useState<number | 'all'>('all');
  const [trendType, setTrendType] = useState<'line' | 'bar' | 'area'>('bar');
  const [scoreSort, setScoreSort] = useState<'lesson' | 'asc' | 'desc'>('lesson');
  const [showListening, setShowListening] = useState(true);
  const [showCorrectRate, setShowCorrectRate] = useState(true);
  const [distType, setDistType] = useState<'pie' | 'bar' | 'radar'>('radar');
  const classReportRef = useRef<HTMLDivElement>(null);
  const personalReportRef = useRef<HTMLDivElement>(null);
  const [classImageBusy, setClassImageBusy] = useState(false);

  // 所有课次
  const allLessons = useMemo(() => {
    const lessons = Array.from(new Set(records.map(r => r.lessonNumber))).sort((a, b) => a - b);
    return lessons;
  }, [records]);

  // 合并各课次自定义列（按 id 去重）供“自定义维度”统计
  const allCustomFields = useMemo(() => {
    const seen = new Map<string, import('@/types').CustomField>();
    Object.values(lessonConfigs).forEach(cfg => {
      (cfg.customFields || []).forEach(cf => { if (!seen.has(cf.id)) seen.set(cf.id, cf); });
    });
    return Array.from(seen.values()).sort((a, b) => a.order - b.order);
  }, [lessonConfigs]);

  // 附加项清单（如口语得分）：不计入小测，但属于作业成绩的一部分 → 单独统计
  const optionalScoreFields = useMemo(() => {
    const seen = new Map<string, { name: string; fullScore: number; ids: string[] }>();
    Object.keys(lessonConfigs).forEach(k => {
      (lessonConfigs[k]?.questionTypes || []).forEach(qt => {
        if (!qt.excludeFromTotal) return;
        const cur = seen.get(qt.name) || { name: qt.name, fullScore: qt.fullScore, ids: [] as string[] };
        if (!cur.ids.includes(qt.id)) cur.ids.push(qt.id);
        seen.set(qt.name, cur);
      });
    });
    return Array.from(seen.values());
  }, [lessonConfigs]);

  // 口语档位判定：按「各课次自己的班级上下文」算 —— 个人报告跨课次聚合时也不会串档。
  // records 是全班所有课次的记录，buildOralRatings 内部按课次分组算班均，并自动排除请假/缺勤。
  const oralRatings = useMemo(() => {
    const fullScoreById = new Map<string, number>();
    Object.keys(lessonConfigs).forEach(k => (lessonConfigs[k]?.questionTypes || []).forEach(qt => {
      if (qt.excludeFromTotal) fullScoreById.set(qt.id, qt.fullScore);
    }));
    return buildOralRatings(
      records,
      optionalScoreFields.flatMap(f => f.ids),
      (qtId) => fullScoreById.get(qtId) || 0,
      oralRating
    );
  }, [lessonConfigs, records, optionalScoreFields, oralRating]);

  /** 统计某批记录在附加项上的表现：只累加"已登记"的值，未登记不计入 */
  // 用 useCallback 而非普通函数：它闭包了 oralRatings/oralRating，
  // 下面两个 useMemo 必须能把它列进依赖 —— 否则老师改了档位配置而记录未变时，
  // 报告里的档位分布会停在旧结果（与上午修过的「切课次状态残留」同一类缺陷）
  const summarizeOptional = useCallback((field: { name: string; ids: string[] }, recs: StudentRecord[]) => {
    const values = recs
      .map(r => field.ids.map(id => r.scores?.[id]).find(v => typeof v === 'number'))
      .filter((v): v is number => typeof v === 'number');
    // 档位分布：只收「拿到了判定」的记录（未登记 / 请假缺勤不在内，不会被算进任何档）
    const rated = recs
      .flatMap(r => field.ids.map(id => oralRatings.get(oralKey(r.id, id))))
      .filter((v): v is OralRating => !!v);
    return {
      name: field.name,
      registered: values.length,
      total: recs.length,
      avg: values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : 0,
      /** 档位分布（如 很棒哦👍 × 3）；无判定时为全 0，展示层据此隐藏 */
      distribution: oralDistribution(rated, oralRating),
      ratedCount: rated.length,
    };
  }, [oralRatings, oralRating]);

  // 动态选项清单：跨课次收集当前配置里出现过的选项（改文案后统计自动跟随）
  const attendanceOptions = useMemo(() => collectOptions(lessonConfigs, 'attendanceOptions'), [lessonConfigs]);
  const homeworkOptions = useMemo(() => collectOptions(lessonConfigs, 'homeworkOptions'), [lessonConfigs]);
  const listeningOptions = useMemo(() => collectOptions(lessonConfigs, 'listeningOptions'), [lessonConfigs]);

  // 获取选中学生的所有记录
  const studentRecords = useMemo(() => {
    return records.filter(r => r.studentName === selectedStudent).sort((a, b) => a.lessonNumber - b.lessonNumber);
  }, [records, selectedStudent]);

  // 获取选中学生的校内成绩
  const studentSchoolScores = useMemo(() => {
    return schoolScores[selectedStudent] || [];
  }, [schoolScores, selectedStudent]);

  // 班级报告使用的记录
  const classReportRecords = useMemo(() => {
    if (selectedLesson === 'all') return records;
    return records.filter(r => r.lessonNumber === selectedLesson);
  }, [records, selectedLesson]);

  // 计算学生统计数据
  const studentStats = useMemo(
    () => computeStudentReportStats(studentRecords, lessonConfigs, { attendanceOptions, homeworkOptions, listeningOptions }),
    [studentRecords, lessonConfigs, attendanceOptions, homeworkOptions, listeningOptions]
  );

  // 班级统计数据
  const classStats = useMemo(
    () => computeClassReportStats(classReportRecords, lessonConfigs, { attendanceOptions, homeworkOptions, listeningOptions }),
    [classReportRecords, lessonConfigs, attendanceOptions, homeworkOptions, listeningOptions]
  );

  // 饼图数据 - 题型得分分布
  const pieData = useMemo(() => {
    if (!studentStats) return [];
    const acc = new Map<string, { name: string; color: string; sum: number; full: number }>();
    studentStats.avgQuestionTypeScores.forEach(qt => {
      const full = Number(qt.fullScore) || 0;
      if (full <= 0) return;
      const def = categoryOf(qt.name, qtCategoryOverrides);
      const cur = acc.get(def.name) || { name: def.name, color: categoryColor(def.name), sum: 0, full: 0 };
      cur.sum += Number(qt.avgScore) || 0;
      cur.full += full;
      acc.set(def.name, cur);
    });
    const order = KNOWN_CATEGORIES;
    return [...acc.values()]
      .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))
      .map(c => ({
        name: c.name,
        value: Math.round(c.sum * 10) / 10,
        color: c.color,
        full: Math.round(c.full * 10) / 10,
        rate: c.full > 0 ? Math.round((c.sum / c.full) * 1000) / 10 : 0,
      }));
  }, [studentStats, qtCategoryOverrides]);

  // 柱状图数据 - 各课次成绩（支持排序切换）
  const barData = useMemo(() => {
    const list = studentRecords.filter(r => isReportAssessed(r, lessonConfigs[r.lessonNumber])).map(r => {
      const row: Record<string, number | string> = {
        lesson: `第${r.lessonNumber}课`,
        lessonNum: r.lessonNumber,
        score: r.totalScore,
        correctRate: r.correctRate,
        // 各课次真实满分（题型配置动态变化，非固定值）
        fullMark: getLessonFullScore(lessonConfigs[r.lessonNumber]) || 100,
      };
      const cfg = lessonConfigs[r.lessonNumber];
      const acc = new Map<string, number>();
      (cfg?.questionTypes || []).filter(qt => !qt.excludeFromTotal).forEach(qt => {
        const v = r.scores?.[qt.id] as unknown;
        if (v == null || String(v).trim() === '') return;
        const num = Number(v);
        if (!Number.isFinite(num)) return;
        const def = categoryOf(qt.name, qtCategoryOverrides);
        acc.set(def.name, (acc.get(def.name) || 0) + num);
      });
      acc.forEach((v, name) => { row[name] = Math.round(v * 10) / 10; });
      return row;
    });
    if (scoreSort === 'asc') list.sort((a, b) => Number(a.score) - Number(b.score));
    if (scoreSort === 'desc') list.sort((a, b) => Number(b.score) - Number(a.score));
    return list;
  }, [studentRecords, scoreSort, lessonConfigs, qtCategoryOverrides]);

  // 口语类统计行：个人报告用（选中学生）/ 班级报告用（全班）
  const optionalStudentRows = useMemo(
    () => optionalScoreFields.map(f => summarizeOptional(f, studentRecords)),
    [optionalScoreFields, studentRecords, summarizeOptional]
  );
  const optionalClassRows = useMemo(
    () => optionalScoreFields.map(f => summarizeOptional(f, classReportRecords)),
    [optionalScoreFields, classReportRecords, summarizeOptional]
  );

  // 班级组合图数据：每次课「班级平均正确率（柱）+ 最高/最低（线）+ 目标线 + 达标人数」
  const classComboTrend = useMemo(() => {
    const scored = classReportRecords.filter(r => isReportAssessed(r, lessonConfigs[r.lessonNumber]));
    const lessons = Array.from(new Set(scored.map(r => r.lessonNumber))).sort((a, b) => a - b);
    return lessons.map(ln => {
      const rs = scored.filter(r => r.lessonNumber === ln);
      const rates = rs.map(r => r.correctRate);
      return {
        lesson: `第${ln}课`,
        班级平均: rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10 : 0,
        班级最高: rates.length ? Math.max(...rates) : 0,
        班级最低: rates.length ? Math.min(...rates) : 0,
        达标人数: rs.filter(r => r.correctRate >= 80).length,
        人数: rs.length,
      };
    });
  }, [classReportRecords, lessonConfigs]);

  // 组合图数据：每次课「本生正确率（柱）+ 班级平均/最高（线）+ 目标线」
  // 统一用正确率口径，跨课次可比（各次满分不同，绝对分不可比）
  const comboTrend = useMemo(() => {
    const classPresent = records.filter(r => isReportAssessed(r, lessonConfigs[r.lessonNumber]));
    return studentRecords.filter(r => isReportAssessed(r, lessonConfigs[r.lessonNumber])).map(r => {
      const sameLesson = classPresent.filter(x => x.lessonNumber === r.lessonNumber);
      const rates = sameLesson.map(x => x.correctRate);
      const avg = rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10 : 0;
      const row: Record<string, number | string | null> = {
        lesson: `第${r.lessonNumber}课`,
        学生正确率: r.correctRate,
        班级平均: avg,
        班级最高: rates.length ? Math.max(...rates) : 0,
        班级排名: r.rank,
      };
      const cfg = lessonConfigs[r.lessonNumber];
      const acc = new Map<string, { s: number; f: number }>();
      (cfg?.questionTypes || []).filter(qt => !qt.excludeFromTotal).forEach(qt => {
        const v = r.scores?.[qt.id] as unknown;
        if (v == null || String(v).trim() === '') return;
        const num = Number(v);
        if (!Number.isFinite(num)) return;
        const def = categoryOf(qt.name, qtCategoryOverrides);
        const b = acc.get(def.name) || { s: 0, f: 0 };
        b.s += num;
        b.f += Number(qt.fullScore) || 0;
        acc.set(def.name, b);
      });
      acc.forEach((b, name) => { row[name] = b.f > 0 ? Math.round((b.s / b.f) * 1000) / 10 : null; });
      return row;
    });
  }, [studentRecords, records, lessonConfigs, qtCategoryOverrides]);


  // 班级板块得分率：与个人雷达使用同一归类，给「知识表现」提供班级平均对照。
  const classCategoryRates = useMemo(() => {
    const acc = new Map<string, { score: number; full: number }>();
    records.forEach(record => {
      const cfg = lessonConfigs[record.lessonNumber];
      if (!cfg || !isReportAssessed(record, cfg)) return;
      (cfg.questionTypes || []).filter(qt => !qt.excludeFromTotal).forEach(qt => {
        const raw = record.scores?.[qt.id];
        if (raw == null || String(raw).trim() === '') return;
        const score = Number(raw);
        if (!Number.isFinite(score)) return;
        const category = categoryOf(qt.name, qtCategoryOverrides).name;
        const cur = acc.get(category) || { score: 0, full: 0 };
        cur.score += score;
        cur.full += Number(qt.fullScore) || 0;
        acc.set(category, cur);
      });
    });
    return new Map([...acc.entries()].map(([name, value]) => [
      name,
      value.full > 0 ? Math.round(value.score / value.full * 1000) / 10 : 0,
    ]));
  }, [records, lessonConfigs, qtCategoryOverrides]);

  // 雷达图数据 - 能力维度（坐标轴上限取各题型真实满分，而非写死 100）
  const radarData = useMemo(() => {
    if (!studentStats) return [];
    // 能力维度（雷达）按大题型板块归类 —— 轴=语法/词汇/阅读/听说/写作，
    // 轴值=板块得分率（成员合计得分 ÷ 合计满分），口径与分布图一致。
    const items = studentStats.avgQuestionTypeScores
      .filter(qt => (Number(qt.fullScore) || 0) > 0)
      .map(qt => ({ name: qt.name, rate: (Number(qt.avgScore) || 0) / (Number(qt.fullScore) || 1) * 100 }));
    return aggregateByCategory(items, qtCategoryOverrides).map(c => ({
      subject: c.name,
      A: c.rate,
      B: classCategoryRates.get(c.name) ?? 0,
      fullMark: 100,
    }));
  }, [studentStats, qtCategoryOverrides, classCategoryRates]);

  // 校内成绩表格数据
  const examTableData = useMemo(() => {
    return studentSchoolScores.map(score => ({
      examName: score.examName,
      date: score.date,
      score: score.score,
      totalScore: score.totalScore,
      rate: score.totalScore > 0 ? Math.round((score.score / score.totalScore) * 100) : 0,
      classRank: schoolRankLabel(score, 'class'),
      gradeRank: schoolRankLabel(score, 'grade')
    }));
  }, [studentSchoolScores]);

  const reportRange = selectedLesson === 'all' ? '全部课次' : `第${selectedLesson}课`;
  const exportClassReportImage = async () => {
    if (!classReportRef.current || classImageBusy) return;
    setClassImageBusy(true);
    try {
      await downloadImage(classReportRef.current, `${currentClassName}_学情报告_${reportRange}.png`, { minWidth: 1080 });
    } catch (error) {
      console.error(error);
      toast.error('班级报告导出失败，请重试');
    } finally {
      setClassImageBusy(false);
    }
  };

  const exportClassReportCSV = () => {
    if (!classStats) return;
    const rows: unknown[][] = [
      ['项目', '数值'], ['班级', currentClassName], ['课次范围', reportRange],
      ['平均分', classStats.avgScore], ['最高分', classStats.maxScore], ['最低分', classStats.minScore],
      ['平均正确率', `${classStats.avgCorrectRate}%`], ['参评学生数（去重）', classStats.validCount],
      ['有效测评记录数', classStats.validRecordCount], [],
      ['分数段', selectedLesson === 'all' ? '人次' : '人数'],
      ...classStats.distribution.map(d => [d.label, d.count]), [],
      ['题型', '平均分', '满分', '正确率'],
      ...classStats.questionTypeAvg.map(qt => [qt.name, qt.avgScore, qt.fullScore, `${qt.correctRate}%`]), [],
      ['薄弱题型', '得分率'],
      ...classStats.weakPoints.map(qt => [qt.name, `${qt.correctRate}%`]),
    ];
    downloadText('\uFEFF' + rows.map(csvRow).join('\n'), `${currentClassName}_班级学情_${reportRange}.csv`, 'text/csv;charset=utf-8');
  };

  const personalView = (
    <PersonalReport
      studentRecords={studentRecords} studentStats={studentStats} examTableData={examTableData}
      pieData={pieData} barData={barData} comboTrend={comboTrend} optionalRows={optionalStudentRows}
      radarData={radarData} currentClassName={currentClassName} selectedStudent={selectedStudent}
      getNickname={getNickname} trendType={trendType} setTrendType={setTrendType} scoreSort={scoreSort}
      setScoreSort={setScoreSort} showListening={showListening} setShowListening={setShowListening}
      showCorrectRate={showCorrectRate} setShowCorrectRate={setShowCorrectRate} distType={distType}
      setDistType={setDistType} lessonConfigs={lessonConfigs} customFields={allCustomFields}
      personalReportRef={personalReportRef} exportOnly={!!captureFor}
    />
  );

  if (captureFor) return <div className="report-zoom">{personalView}</div>;

  if (students.length === 0) {
    return (
      <div className="text-center py-16">
        <div className="w-24 h-24 bg-[rgb(var(--brand-rgb)/0.13)] rounded-2xl flex items-center justify-center mx-auto mb-6">
          <FileText className="w-12 h-12 text-[color:var(--brand)]" />
        </div>
        <h3 className="text-xl font-semibold text-[color:var(--ink)] mb-2">暂无学生数据</h3>
        <p className="text-[color:var(--ink-4)]">还没添加学生——先在「学情记录」里把班级学员建好，这里就能看到每个人的学情报告了</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 报告模式切换 */}
      <Card className="liquid-glass-card">
        <CardContent className="p-4">
          <div className="flex flex-wrap items-center gap-4">
            <Tabs value={reportMode} onValueChange={(v) => setReportMode(v as typeof reportMode)} className="w-auto">
              <TabsList className="mode-seg-grid w-64">
                <TabsTrigger value="personal" className="gap-2">
                  <User className="w-4 h-4" />
                  个人报告
                </TabsTrigger>
                <TabsTrigger value="class" className="gap-2">
                  <Users className="w-4 h-4" />
                  班级报告
                </TabsTrigger>
              </TabsList>
            </Tabs>

            {reportMode === 'personal' ? (
              <>
                <span className="font-medium text-[color:var(--ink-2)]">选择学生：</span>
                <Select value={selectedStudent} onValueChange={setSelectedStudent}>
                  <SelectTrigger className="w-full sm:w-64 liquid-glass-input">
                    <SelectValue placeholder="选择学生" />
                  </SelectTrigger>
                  <SelectContent>
                    {students.map(student => (
                      <SelectItem key={student} value={student}>
                        {student} ({getNickname(student)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            ) : (
              <>
                <span className="font-medium text-[color:var(--ink-2)]">选择课次：</span>
                <Select value={String(selectedLesson)} onValueChange={(v) => setSelectedLesson(v === 'all' ? 'all' : Number(v))}>
                  <SelectTrigger className="w-full sm:w-48 liquid-glass-input">
                    <SelectValue placeholder="选择课次" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部课次</SelectItem>
                    {allLessons.map(lesson => (
                      <SelectItem key={lesson} value={String(lesson)}>第{lesson}课</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="hidden sm:block flex-1" />
                <div className="flex flex-wrap gap-2" data-html2canvas-ignore="true">
                  <Button variant="outline" size="sm" className="gap-2" onClick={exportClassReportCSV}>
                    <FileSpreadsheet className="w-4 h-4" />
                    导出CSV
                  </Button>
                  <Button variant="outline" size="sm" className="gap-2" onClick={exportClassReportImage} disabled={classImageBusy || !classStats}>
                    <ImageIcon className="w-4 h-4" />
                    导出图片
                  </Button>
                </div>
              </>
            )}
            <ClassImageExport className={currentClassName} studentNames={enrolledStudents}
              renderImage={(name, kind) => {
                const entries = records.filter(row => row.studentName === name && hasLessonEntry(row));
                if (!entries.length) return null;
                if (kind === 'trend') return studentTrendMarkup(name, currentClassName, entries, records, getLessonConfig);
                if (kind === 'report') return <StudentReport {...props} captureFor={name} />;
                return (
                  <StudentAnalysis exportOnly isOpen onClose={() => {}} studentName={name} nickname={name}
                    initialClassId={currentClassId}
                    allRecords={[{ classId: currentClassId, className: currentClassName, records: entries }]}
                    recordsByClass={{ [currentClassId]: records }} schoolScores={schoolScores[name] ?? []}
                    getLessonConfig={(_id, lesson) => getLessonConfig(lesson)} qtCategoryOverrides={qtCategoryOverrides} />
                );
              }} />
          </div>
        </CardContent>
      </Card>

      <div className="report-zoom">
      {reportMode === 'personal' ? (
        personalView
      ) : (
        <div ref={classReportRef} className="class-report-shell space-y-6">
          <ClassReport
            qtCategoryOverrides={qtCategoryOverrides}
            currentClassName={currentClassName}
            selectedLesson={selectedLesson}
            classStats={classStats}
            classComboTrend={classComboTrend}
            optionalRows={optionalClassRows}
            classReportRecords={classReportRecords}
            getNickname={getNickname}
            customFields={allCustomFields}
            lessonConfigs={lessonConfigs}
          />
        </div>
      )}
      </div>
    </div>
  );
}

