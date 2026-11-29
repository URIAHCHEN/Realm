import { schoolRankLabel, schoolScoreInClass } from '@/lib/scoreIntake';
// 学员学情分析弹窗 —— 现代化管理后台风格：KPI 总览 + 多维图表 + 课次时间线 + 校内成绩
import { useState, useMemo, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  LineChart,
  BarChart,
  ReferenceLine,
  LabelList,
} from 'recharts';
import {
  TrendingUp, TrendingDown, Minus, BarChart3, Activity, School,
  CalendarCheck, BookOpen, Mic, Trophy, Layers, FileText, Target, Download } from 'lucide-react';
import type { StudentRecord, LessonConfig, SchoolScore } from '@/types';

import { attendanceRateOf, isAbsentRecord, isQuizAssessed, isRecordedQuiz } from '@/lib/attendance';
import {
  AXIS_TICK, AXIS_TICK_SM, AXIS_TICK_XS, GRID, TOOLTIP_CONTENT, TOOLTIP_LABEL,
  LEGEND_STYLE, LEGEND_STYLE_SM, CHART_GOOD, CHART_WARN, CHART_NEUTRAL,
} from '@/lib/chartTheme';
import { useChartMotion } from '@/lib/chartMotion';
import { getLessonFullScore } from '@/lib/lessonFullScore';
import { buildTrendExportHTML } from '@/lib/trendExport';
import { aggregateByCategory } from '@/lib/qtCategories';
import { studentLessonTrend } from '@/lib/lessonStats';

interface StudentAnalysisProps {
  isOpen: boolean;
  onClose: () => void;
  studentName: string;
  nickname: string;
  allRecords: { classId: string; className: string; records: StudentRecord[] }[];
  schoolScores: SchoolScore[];
  initialClassId: string;
  recordsByClass: Record<string, StudentRecord[]>;
  getLessonConfig: (classId: string, lessonNumber: number) => LessonConfig;
  /** 题型大类归类的人工覆盖（雷达/趋势/对比按大类统计） */
  qtCategoryOverrides?: Record<string, string>;
}

// 图表统一主题（lib/chartTheme）：字体/刻度/网格/tooltip/图例/语义色全站一致
const tooltipStyle = TOOLTIP_CONTENT;

// 选项着色：按语义关键词判断，不再硬编码旧版选项文本
// （老师改选项文案、或导入的是新选项时，颜色依然正确）
function optionToneClass(value: string): string {
  const v = (value || '').trim();
  if (!v) return 'bg-slate-50 text-slate-400 border-slate-200';
  if (/请假|调课/.test(v)) return 'bg-blue-50 text-blue-700 border-blue-200';
  if (/缺勤|未完成|未做完|没带/.test(v)) return 'bg-rose-50 text-rose-700 border-rose-200';
  if (/迟到|补发|按要求|不过关|欠缺|走神|内向|需要|留意/.test(v)) return 'bg-amber-50 text-amber-700 border-amber-200';
  if (/完成|准时|很棒|优秀|认真|积极|超赞|圆满|参与|细心/.test(v)) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  return 'bg-slate-50 text-slate-600 border-slate-200';
}

const statusBadge = (value: string | undefined) => (
  <Badge variant="outline" className={`text-xs ${optionToneClass(value || '')}`}>{value || '—'}</Badge>
);
const attendanceBadge = (status: string) => statusBadge(status);
const homeworkBadge = (status: string) => statusBadge(status);
const listeningBadge = (status: string, score?: number) => (
  <Badge variant="outline" className={`text-xs ${optionToneClass(status === '具体分数' ? '完成' : status)}`}>
    <Mic className="w-3 h-3 mr-1" />
    {status === '具体分数' ? `${score ?? 0}分` : (status || '—')}
  </Badge>
);

// KPI 卡片
function KpiCard({ icon, label, value, sub, tone }: { icon: React.ReactNode; label: string; value: string | number; sub?: string; tone: string }) {
  // 2026-10-24：多彩渐变方块改为统一品牌风（tone 仅保留签名兼容，不再决定配色）
  void tone;
  return (
    <div className="sa-kpi">
      <div className="sa-kpi-ico">{icon}</div>
      <div className="min-w-0">
        <p className="sa-kpi-label">{label}</p>
        <p className="sa-kpi-value">{value}<span className="sa-kpi-sub">{sub}</span></p>
      </div>
    </div>
  );
}

// 单条课次时间线卡片
function LessonTimelineCard({ record, lessonConfig }: { record: StudentRecord; lessonConfig: LessonConfig }) {
  // 关键修复：每一课次用**它自己的**题型配置与满分渲染
  // （原来统一取最新课次的题型，导致 Day1 显示 Day2 的题型、分数全为 0）
  const questionTypes = lessonConfig.questionTypes || [];
  const fullScore = getLessonFullScore(lessonConfig);
  const rateTrend = record.correctRate >= 80 ? 'text-emerald-600' : record.correctRate >= 60 ? 'text-amber-600' : 'text-rose-600';
  return (
    <div className="relative pl-6">
      {/* 时间线轴点 */}
      <div className="absolute left-0 top-6 w-3 h-3 rounded-full bg-[color:var(--brand)] ring-4 ring-[rgb(var(--brand-rgb)/0.15)]" />
      <div className="absolute left-[5.5px] top-9 bottom-0 w-px bg-slate-200" />
      <div className="rounded-2xl bg-white/80 backdrop-blur border border-black/5 p-4 shadow-sm mb-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-800">Day{record.lessonNumber}</span>
            <span className="text-xs text-slate-400">{record.date}</span>
          </div>
          <div className="flex items-center gap-2">
            {attendanceBadge(record.attendance)}
            {homeworkBadge(record.homeworkStatus)}
            {listeningBadge(record.listeningStatus, record.listeningScore)}
          </div>
        </div>
        {/* 题型得分条 */}
        <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-2 mb-3">
          {questionTypes.map(qt => {
            const score = record.scores[qt.id] || 0;
            const pct = qt.fullScore > 0 ? Math.min(100, (score / qt.fullScore) * 100) : 0;
            const barColor = pct >= 85 ? 'bg-emerald-400' : pct >= 70 ? 'bg-sky-400' : pct >= 55 ? 'bg-amber-400' : 'bg-rose-400';
            return (
              <div key={qt.id}>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-500">{qt.name}</span>
                  <span className="font-semibold text-slate-700 tabular-nums">{score}<span className="text-slate-400 font-normal">/{qt.fullScore}</span></span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                  <div className={`h-full rounded-full ${barColor} motion-progress-fill`} style={{ transform: `scaleX(${pct / 100})` }} />
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-bold text-lg text-[color:var(--brand)]">{record.totalScore}<span className="text-xs font-medium text-slate-400">/{fullScore}</span></span>
          <Badge variant="outline" className="text-xs bg-slate-50 text-slate-600 border-slate-200">第 {record.rank} 名</Badge>
          <span className={`font-semibold ${rateTrend}`}>正确率 {record.correctRate}%</span>
          {record.note && <span className="text-xs text-slate-400 truncate max-w-[240px]" title={record.note}>📝 {record.note}</span>}
        </div>
      </div>
    </div>
  );
}

const esc = (v: unknown) => String(v ?? '');

export function StudentAnalysis({
  isOpen,
  onClose,
  studentName,
  nickname,
  allRecords,
  schoolScores,
  initialClassId,
  recordsByClass,
  getLessonConfig,
  qtCategoryOverrides
}: StudentAnalysisProps) {
  const chartMotion = useChartMotion();
  const [selectedClassId, setSelectedClassId] = useState(initialClassId);
  const currentClassData = allRecords.find(data => data.classId === selectedClassId) ?? allRecords[0];
  const classRecords = currentClassData ? recordsByClass[currentClassData.classId] : undefined;
  const records = useMemo(() =>
    [...(currentClassData?.records || [])].sort((a, b) => a.lessonNumber - b.lessonNumber),
    [currentClassData]
  );

  // 该生所有课次出现过的题型名（按首次出现顺序去重）——跨课次分析按「题型名」对齐，
  // 因为不同课次的题型 id 不同，按 id 对齐会全部为 0（原雷达图空白即由此而来）
  const qtNames = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    records.forEach(r => {
      getLessonConfig(currentClassData.classId, r.lessonNumber).questionTypes.forEach(qt => {
        if (!seen.has(qt.name)) { seen.add(qt.name); list.push(qt.name); }
      });
    });
    return list;
  }, [records, currentClassData, getLessonConfig]);

  /**
   * 某课次某题型的得分率（用该课次自己的满分作分母）。
   * 返回 null 的三种情况都表示"没有有效数据"（雷达/趋势/对比会跳过，不按 0 分算）：
   *  ① 该课次没有此题型；② 该课次满分为 0；③ 该课次的分数未录入（undefined/空串）。
   * 修复（2026-10-11 用户反馈"最弱项 语篇填词 0%"）：原实现 `(record.scores[qt.id] || 0)`
   * 会把"未录入"当成"考了 0 分"，导致雷达/趋势出现假 0% 并误判最弱项。
   */
  const rateOfQt = (record: StudentRecord, qtName: string): number | null => {
    const cfg = getLessonConfig(currentClassData.classId, record.lessonNumber);
    const qt = cfg.questionTypes.find(q => q.name === qtName);
    if (!qt || !qt.fullScore || isAbsentRecord(record) || (!qt.excludeFromTotal && !isQuizAssessed(record, cfg))) return null;
    const raw = record.scores?.[qt.id] as unknown;
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const v = Number(raw);
    if (!Number.isFinite(v)) return null;
    return Math.round((Math.max(0, v) / qt.fullScore) * 1000) / 10;
  };

  /** 有实际得分数据的题型名（至少一次有效录入）—— 雷达/趋势/对比都只用这份，避免"零样本 0%"混进结论 */
  const qtNamesWithData = useMemo(() => {
    return qtNames.filter(name => records.some(r => rateOfQt(r, name) != null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qtNames, records, currentClassData, getLessonConfig]);

  /** 逐题型明细（得分率 + 样本数）→ 大类聚合（语法/词汇/阅读/听说/写作），全部分析图共用 */
  const qtDetailItems = useMemo(() => {
    return qtNamesWithData.map(name => {
      const pcts = records.map(r => rateOfQt(r, name)).filter((v): v is number => v != null);
      return { name, rate: pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10 : 0, count: pcts.length };
    }).filter(x => x.count > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qtNamesWithData, records, currentClassData, getLessonConfig]);

  /** 板块聚合结果（类别名/颜色/板块得分率/样本数/成员题型） */
  const categories = useMemo(() => aggregateByCategory(qtDetailItems, qtCategoryOverrides), [qtDetailItems, qtCategoryOverrides]);

  const quizRecords = useMemo(() => records.filter(record =>
    isRecordedQuiz(record, getLessonConfig(currentClassData.classId, record.lessonNumber))),
    [records, currentClassData, getLessonConfig]);

  // 考勤统计使用全部课次，成绩只使用已登记的小测。
  const kpis = useMemo(() => {
    if (records.length === 0) return null;
    const scores = quizRecords.map(r => r.totalScore);
    const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length * 10) / 10 : 0;
    const max = scores.length ? Math.max(...scores) : 0;
    const min = scores.length ? Math.min(...scores) : 0;
    const avgRate = quizRecords.length
      ? Math.round(quizRecords.reduce((a, r) => a + r.correctRate, 0) / quizRecords.length * 10) / 10 : 0;
    const latest = quizRecords.at(-1) ?? records[records.length - 1];
    const prev = quizRecords.at(-2);
    const trend = prev ? Math.round((latest.totalScore - prev.totalScore) * 10) / 10 : 0;
    const fullScore = getLessonFullScore(getLessonConfig(currentClassData.classId, latest.lessonNumber));
    const attendanceRate = attendanceRateOf(records.map(r => r.attendance));
    return { total: records.length, avg, max, min, avgRate, latest, trend, fullScore, attendanceRate };
  }, [quizRecords, records, currentClassData, getLessonConfig]);

  const trendChartData = useMemo(() =>
    quizRecords.map(r => ({ name: `D${r.lessonNumber}`, 总分: r.totalScore, 正确率: r.correctRate })),
    [quizRecords]
  );
  const rateAvg = kpis?.avgRate ?? 0;

  // 各题型得分率对比：本人 vs 班级平均（都用各课次自己的满分作分母，跨课次取均值）
  // 用途：与雷达图配对 —— 雷达看"形状"，这里看"与班均的具体差距"，并标出 85/60 分档线
  // 板块得分率对比（2026-10-16 按大类聚合）：本人 vs 班级平均
  const qtCompareData = useMemo(() => {
    if (qtNamesWithData.length === 0) return [];
    const classPool = classRecords || [];
    const avg = (a: number[]) => a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : 0;
    const mineItems = qtNamesWithData.map(name => {
      const pcts = records.map(r => rateOfQt(r, name)).filter((v): v is number => v != null);
      return { name, rate: avg(pcts), count: pcts.length };
    }).filter(x => x.count > 0);
    const clsItems = qtNamesWithData.map(name => {
      const pcts = classPool.map(r => rateOfQt(r, name)).filter((v): v is number => v != null);
      return { name, rate: avg(pcts), count: pcts.length };
    }).filter(x => x.count > 0);
    const mineAgg = aggregateByCategory(mineItems, qtCategoryOverrides);
    const clsAgg = aggregateByCategory(clsItems, qtCategoryOverrides);
    return mineAgg.map(m => ({
      key: m.key, name: m.name, color: m.color, members: m.members,
      本人: m.rate, 班均: clsAgg.find(c => c.key === m.key)?.rate ?? 0, mineCount: m.count,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qtNamesWithData, records, classRecords, currentClassData, getLessonConfig, qtCategoryOverrides]);

  // 能力维度雷达（2026-10-16：按大题型板块归类 —— 轴=语法/词汇/阅读/听说/写作）
  const radarData = useMemo(() => {
    if (records.length === 0) return [];
    return categories.map(c => ({
      subject: c.name,
      得分率: c.rate,
      课次数: c.count,
    }));
  }, [records.length, categories]);

  // 各题型「得分率」多线趋势（统一换算成百分比，跨课次可比；
  // 原实现直接画原始分数，题型满分不同会导致曲线误导）
  const qtTrendData = useMemo(() => {
    return records.map(r => {
      const row: Record<string, string | number | null> = { name: `D${r.lessonNumber}` };
      // 该课次逐题型得分率 → 大类加权聚合（断点＝该课次无此板块数据）
      const items = qtNamesWithData
        .map(name => { const v = rateOfQt(r, name); return v == null ? null : { name, rate: v, count: 1 }; })
        .filter((x): x is { name: string; rate: number; count: number } => x != null);
      aggregateByCategory(items, qtCategoryOverrides).forEach(c => { row[c.name] = c.rate; });
      return row;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, qtNamesWithData, currentClassData, getLessonConfig, qtCategoryOverrides]);

  const trendCardRef = useRef<HTMLDivElement>(null);
  const [exportingTrend, setExportingTrend] = useState(false);

  // 导出「入门测趋势」为 PNG，文件名带学生姓名，便于直接发给家长
  // 入门测趋势导出：走独立导出模板（离屏渲染），不再直接截界面卡片
  //  —— 原实现会把「导出图片」按钮截进图里，且 truncate 副标题在 html2canvas 下字形被裁（字体异常）
  const handleExportTrend = async () => {
    if (exportingTrend) return;
    setExportingTrend(true);
    let container: HTMLDivElement | null = null;
    try {
      const latest = quizRecords.at(-1);
      const fullScore = latest ? getLessonFullScore(getLessonConfig(currentClassData.classId, latest.lessonNumber)) : 0;
      container = document.createElement('div');
      container.style.cssText = 'position:fixed;left:-20000px;top:0;width:1200px;z-index:-1;pointer-events:none;';
      container.innerHTML = buildTrendExportHTML({
        nickname,
        className: currentClassData.className,
        fullScore,
        rows: entranceTrend.map(t => ({
          lesson: t.lesson, rate: t.学生正确率, classMax: t.班级最高, classAvg: t.班级平均,
          rank: t.班级排名, size: t.班级人数,
        })),
        generatedAt: new Date(),
      });
      document.body.appendChild(container);
      // 等 DOM/字体就绪（离屏节点参与布局后再截图，避免空图）
      await new Promise(r => setTimeout(r, 320));
      const target = container.firstElementChild as HTMLElement;
      const html2canvas = (await import('html2canvas')).default;
      const canvas = await html2canvas(target, {
        backgroundColor: '#ffffff', scale: 2, useCORS: true, logging: false,
        width: target.offsetWidth, height: target.offsetHeight,
      });
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `${nickname}_入门测趋势.png`;
      a.click();
      toast.success(`已导出 ${nickname}_入门测趋势.png`);
    } catch (e) {
      toast.error('导出失败：' + (e instanceof Error ? e.message : String(e)));
    } finally {
      container?.remove();
      setExportingTrend(false);
    }
  };

  // 入门测趋势：口径统一走 lib/lessonStats（班级最高/平均/排名/人数），
  // 排名格式为「个人名次 / 当次班级人数」。此前用 allRecords（只含该生）当全班记录，
  // 导致排名恒为 1/1 —— 换用 classRecords 后由深模块统一保证正确。
  const entranceTrend = useMemo(() => {
    const pool = classRecords ?? [];
    const configForLesson = currentClassData ? (lesson: number) => getLessonConfig(currentClassData.classId, lesson) : undefined;
    return studentLessonTrend(records, pool, configForLesson).map(t => ({
      lesson: t.lessonNumber,
      rankText: t.rankText,
      学生正确率: t.rate,
      班级最高: t.classMaxRate,
      班级平均: t.classAvgRate,
      班级排名: t.rank,
      班级人数: t.size,
    }));
  }, [records, currentClassData, classRecords, getLessonConfig]);

  // 校内成绩
  const analysisClassId = currentClassData?.classId ?? initialClassId;
  const schoolData = useMemo(() =>
    schoolScores.filter(score => schoolScoreInClass(score, analysisClassId))
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .map(s => ({
        name: s.date.slice(5),
        exam: s.examName,
        得分率: s.totalScore > 0 ? Math.round((s.score / s.totalScore) * 100 * 10) / 10 : 0,
        score: s.score,
        totalScore: s.totalScore,
        classRank: schoolRankLabel(s, 'class'),
        gradeRank: schoolRankLabel(s, 'grade'),
      })),
    [schoolScores, analysisClassId]
  );

  if (records.length === 0) {
    return (
      <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{nickname} 学情分析</DialogTitle>
          </DialogHeader>
          <div className="text-center py-10 text-slate-400">
            <FileText className="w-14 h-14 mx-auto mb-3" />
            <p>该学员暂无学情记录</p>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[min(1280px,96vw)] w-[96vw] h-[86vh] sm:h-[84vh] overflow-y-auto rounded-3xl">
        <DialogHeader className="space-y-0">
          {/* 头部：头像 + 姓名 + 趋势标识 */}
          <div className="flex items-center gap-4 pt-1">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[rgb(var(--brand-rgb)/0.2)] to-[rgb(var(--brand-rgb)/0.4)] flex items-center justify-center text-2xl font-bold text-[color:var(--brand-strong)] shadow-inner">
              {nickname.slice(0, 1)}
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                {nickname}
                <span className="text-sm font-normal text-slate-400">{studentName !== nickname ? studentName : ''}</span>
              </DialogTitle>
              <div className="flex items-center gap-2 mt-1 flex-wrap">
                {currentClassData && (
                  <Badge variant="outline" className="text-xs bg-[rgb(var(--brand-rgb)/0.08)] text-[color:var(--brand)] border-[rgb(var(--brand-rgb)/0.2)]">
                    <Layers className="w-3 h-3 mr-1" />{currentClassData.className}
                  </Badge>
                )}
                {kpis && kpis.trend !== 0 && (
                  <Badge variant="outline" className={`text-xs ${kpis.trend > 0 ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
                    {kpis.trend > 0 ? <TrendingUp className="w-3 h-3 mr-1" /> : <TrendingDown className="w-3 h-3 mr-1" />}
                    较上次 {kpis.trend > 0 ? '+' : ''}{kpis.trend} 分
                  </Badge>
                )}
                {kpis && kpis.trend === 0 && records.length > 1 && (
                  <Badge variant="outline" className="text-xs bg-slate-50 text-slate-500 border-slate-200">
                    <Minus className="w-3 h-3 mr-1" />与上次持平
                  </Badge>
                )}
              </div>
            </div>
          </div>
        </DialogHeader>

        {/* 多班级切换 */}
        {allRecords.length > 1 && (
          <div className="flex flex-wrap gap-2 -mt-2">
            {allRecords.map(data => (
              <Button
                key={data.classId}
                variant={currentClassData?.classId === data.classId ? 'default' : 'outline'}
                size="sm"
                className={`h-8 rounded-xl ${currentClassData?.classId === data.classId ? 'ios-button' : 'bg-white/60'}`}
                aria-pressed={currentClassData?.classId === data.classId}
                onClick={() => setSelectedClassId(data.classId)}
              >
                {data.className}
              </Button>
            ))}
          </div>
        )}

        {/* KPI 总览 */}
        {kpis && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <KpiCard icon={<BarChart3 className="w-5 h-5 text-white" />} label="累计课次" value={kpis.total} sub="课" tone="bg-gradient-to-br from-sky-400 to-blue-500" />
            <KpiCard icon={<Target className="w-5 h-5 text-white" />} label="平均分" value={kpis.avg} sub={`/${kpis.fullScore}`} tone="bg-gradient-to-br from-[rgb(var(--brand-rgb))] to-[rgb(var(--brand-rgb)/0.7)]" />
            <KpiCard icon={<Trophy className="w-5 h-5 text-white" />} label="最高分" value={kpis.max} sub="分" tone="bg-gradient-to-br from-amber-400 to-orange-500" />
            <KpiCard icon={<CalendarCheck className="w-5 h-5 text-white" />} label="出勤率" value={kpis.attendanceRate} sub="%" tone="bg-gradient-to-br from-emerald-400 to-teal-500" />
          </div>
        )}

        <Tabs defaultValue="overview" className="mt-1">
          {/* 加 ios-tabs-list：全局有 [role=tablist]:not(.ios-tabs-list) 的两列网格规则，
              不排除会变成 2×2 换行；这里是弹窗内的单行 tabs，跟全站标签栏样式一致 */}
          <TabsList className="ios-tabs-list bg-slate-100/80 rounded-2xl p-1 h-auto">
            <TabsTrigger value="overview" className="rounded-xl data-[state=active]:bg-white data-[state=active]:shadow-sm gap-1.5">
              <BarChart3 className="w-4 h-4" />成绩总览
            </TabsTrigger>
            <TabsTrigger value="detail" className="rounded-xl data-[state=active]:bg-white data-[state=active]:shadow-sm gap-1.5">
              <FileText className="w-4 h-4" />课次明细
            </TabsTrigger>
            <TabsTrigger value="school" className="rounded-xl data-[state=active]:bg-white data-[state=active]:shadow-sm gap-1.5">
              <School className="w-4 h-4" />校内成绩
            </TabsTrigger>
          </TabsList>

          {/* 成绩总览 */}
          <TabsContent value="overview" className="space-y-4 mt-4">
            <div className="rounded-2xl bg-white/70 backdrop-blur border border-black/5 p-4 shadow-sm">
              <p className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[color:var(--brand)]" />总分与正确率走势
              </p>
              <p className="text-xs text-slate-400 mt-0.5 mb-3">
                柱=总分（左轴） · 线=正确率（右轴） · 绿虚线=优秀线 85% · 黄虚线=及格线 60% · 灰虚线=本生均值 {rateAvg}%
              </p>
              <div style={{ height: 300 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={trendChartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid {...GRID} />
                    <XAxis dataKey="name" tick={AXIS_TICK} />
                    <YAxis yAxisId="score" tick={AXIS_TICK} />
                    <YAxis yAxisId="rate" orientation="right" domain={[0, 100]} unit="%" tick={AXIS_TICK} />
                    <Tooltip
                      contentStyle={tooltipStyle} labelStyle={TOOLTIP_LABEL}
                      formatter={(value, name) => (name === '正确率' ? [`${value}%`, '正确率'] : [`${value} 分`, '总分'])}
                    />
                    <Legend wrapperStyle={LEGEND_STYLE} />
                    <ReferenceLine yAxisId="rate" y={85} stroke="#7aa88f" strokeDasharray="4 4"
                      label={{ value: '优秀线 85%', fontSize: 11, fill: '#7aa88f', position: 'insideTopRight' }} />
                    <ReferenceLine yAxisId="rate" y={60} stroke="#c39a5f" strokeDasharray="4 4"
                      label={{ value: '及格线 60%', fontSize: 11, fill: '#c39a5f', position: 'insideBottomRight' }} />
                    {rateAvg > 0 && (
                      <ReferenceLine yAxisId="rate" y={rateAvg} stroke="#94a3b8" strokeDasharray="2 4"
                        label={{ value: `本生均值 ${rateAvg}%`, fontSize: 11, fill: '#64748b', position: 'insideLeft' }} />
                    )}
                    <defs>
                      <linearGradient id="saBarGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="rgb(var(--brand-rgb))" stopOpacity={0.85} />
                        <stop offset="100%" stopColor="rgb(var(--brand-rgb))" stopOpacity={0.42} />
                      </linearGradient>
                    </defs>
                    <Bar {...chartMotion} yAxisId="score" dataKey="总分" fill="url(#saBarGrad)" radius={[6, 6, 0, 0]} barSize={22} />
                    <Line {...chartMotion} yAxisId="rate" type="monotone" dataKey="正确率" stroke={CHART_GOOD} strokeWidth={2.5} dot={{ r: 4, fill: CHART_GOOD }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-2xl bg-white/70 backdrop-blur border border-black/5 p-4 shadow-sm">
                <p className="text-sm font-semibold text-slate-700 mb-3 flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[color:var(--brand)]" />能力维度雷达
                  <span className="text-xs font-normal text-slate-400">（按板块：语法/词汇/阅读/听说/写作）</span>
                </p>
                <div style={{ height: 250 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <RadarChart data={radarData} cx="50%" cy="50%" outerRadius="75%">
                      <PolarGrid stroke="rgba(15,23,42,0.07)" />
                      <PolarAngleAxis dataKey="subject" tick={AXIS_TICK_SM} />
                      <PolarRadiusAxis domain={[0, 100]} tick={AXIS_TICK_XS} angle={30} />
                      <Radar {...chartMotion} name="得分率%" dataKey="得分率" stroke="rgb(var(--brand-rgb) / 0.85)" fill="rgb(var(--brand-rgb) / 0.20)" strokeWidth={2} />
                      <Tooltip contentStyle={tooltipStyle} labelStyle={TOOLTIP_LABEL} />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
                {/* 强项 / 弱项小结：一眼给结论，同时填满与右列等高的卡片 */}
                {qtCompareData.length > 0 && (() => {
                  const byRate = [...qtCompareData].sort((a, b) => b.本人 - a.本人);
                  const best = byRate[0];
                  const worst = byRate[byRate.length - 1];
                  const byGap = [...qtCompareData]
                    .map(q => ({ ...q, gap: Math.round((q.本人 - q.班均) * 10) / 10 }))
                    .sort((a, b) => a.gap - b.gap)[0];
                  return (
                    <div className="mt-3 pt-3 border-t border-black/5 space-y-1.5 text-xs">
                      <p className="text-slate-500">
                        最强板块 <span className="font-semibold text-emerald-600">{best.name} {best.本人}%</span>
                        <span className="text-slate-400">（{best.mineCount} 次 · {best.members.slice(0, 3).join('、')}）</span>
                        <span className="mx-2 text-slate-300">|</span>
                        最弱板块 <span className="font-semibold text-rose-500">{worst.name} {worst.本人}%</span>
                        <span className="text-slate-400">（{worst.mineCount} 次 · {worst.members.slice(0, 3).join('、')}）</span>
                      </p>
                      <p className="text-slate-500">
                        与班均差距最大：
                        <span className="font-semibold" style={{ color: byGap.gap >= 0 ? '#047857' : '#b91c1c' }}>
                          {byGap.name} {byGap.gap >= 0 ? '+' : ''}{byGap.gap}%
                        </span>
                        <span className="text-slate-400">（本人 {byGap.本人}% vs 班均 {byGap.班均}%）</span>
                      </p>
                    </div>
                  );
                })()}
              </div>

              {/* 入门测趋势：正确率 / 班级最高 / 班级平均 + 班级排名，可导出为以学生姓名命名的图片 */}
              <div ref={trendCardRef} className="rounded-2xl bg-white/70 backdrop-blur border border-black/5 p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-700 flex items-center gap-2 whitespace-nowrap">
                      <TrendingUp className="w-4 h-4 text-[color:var(--brand)]" />入门测趋势
                    </p>
                    <p className="text-xs text-slate-400 mt-1 leading-5 break-words">
                      {esc(nickname)} · {currentClassData.className} · 共 {entranceTrend.length} 次
                    </p>
                  </div>
                  <Button size="sm" variant="outline" className="h-8 gap-1.5 rounded-[var(--r-md)] shrink-0" onClick={handleExportTrend} disabled={exportingTrend}
                    title="导出为 PNG（文件名带学生姓名）">
                    <Download className="w-3.5 h-3.5" />{exportingTrend ? '导出中…' : '导出图片'}
                  </Button>
                </div>

                {/* 数据表：一眼看清每次课的正确率与班级位置 */}
                <div className="overflow-x-auto mb-3">
                  <table className="w-full text-xs tabular-nums">
                    <thead>
                      <tr className="text-slate-500">
                        <th className="text-left font-semibold py-1.5 px-2 whitespace-nowrap sticky left-0 bg-white/95 z-10">指标</th>
                        {entranceTrend.map(t => (
                          <th key={t.lesson} className="font-semibold py-1.5 px-2 whitespace-nowrap">第{t.lesson}次</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="bg-[rgb(var(--brand-rgb)/0.05)]">
                        <td className="py-1.5 px-2 font-semibold text-slate-600 whitespace-nowrap sticky left-0 bg-[rgb(var(--brand-rgb)/0.05)] z-10">{esc(nickname)}正确率</td>
                        {entranceTrend.map(t => (
                          <td key={t.lesson} className={`py-1.5 px-2 text-center font-bold ${t.学生正确率 >= 80 ? 'text-emerald-600' : t.学生正确率 >= 60 ? 'text-amber-600' : 'text-rose-600'}`}>{t.学生正确率}%</td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1.5 px-2 text-slate-500 whitespace-nowrap sticky left-0 bg-white z-10">班级最高正确率</td>
                        {entranceTrend.map(t => <td key={t.lesson} className="py-1.5 px-2 text-center text-slate-600">{t.班级最高}%</td>)}
                      </tr>
                      <tr>
                        <td className="py-1.5 px-2 text-slate-500 whitespace-nowrap sticky left-0 bg-white z-10">班级平均正确率</td>
                        {entranceTrend.map(t => <td key={t.lesson} className="py-1.5 px-2 text-center text-slate-600">{t.班级平均}%</td>)}
                      </tr>
                      <tr>
                        <td className="py-1.5 px-2 text-slate-500 whitespace-nowrap sticky left-0 bg-white z-10">我的排名 / 班级人数</td>
                        {entranceTrend.map(t => {
                          const { 班级排名: r, 班级人数: size } = t;
                          // 名次语义：前三名金银铜；前 1/3 品牌色；后 1/3 琥珀
                          const tone = r === 1 ? 'text-amber-600' : r === 2 ? 'text-slate-600' : r === 3 ? 'text-orange-700'
                            : size && r <= Math.ceil(size / 3) ? 'text-[color:var(--brand)]' : size && r > size * 2 / 3 ? 'text-amber-600' : 'text-slate-600';
                          return (
                            <td key={t.lesson} className={`py-1.5 px-2 text-center font-semibold tabular-nums ${tone}`}>
                              {t.rankText}
                            </td>
                          );
                        })}
                      </tr>
                      {/* 班级位置条：本人名次落在班级里的位置（越靠右越前），比数字更直观 */}
                      <tr>
                        <td className="py-1.5 px-2 text-slate-500 whitespace-nowrap sticky left-0 bg-white z-10">班级位置</td>
                        {entranceTrend.map(t => {
                          const size = t.班级人数;
                          const pct = size > 1 ? Math.round(((size - t.班级排名) / (size - 1)) * 100) : 100;
                          return (
                            <td key={t.lesson} className="py-2 px-2">
                              <span className="relative block h-1.5 rounded-full bg-slate-100 min-w-[52px]">
                                <span className="absolute -top-[3px] w-3 h-3 rounded-full bg-[color:var(--brand)] border-2 border-white shadow-sm" style={{ left: `calc(${pct}% - 6px)` }} />
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div style={{ height: 250 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={entranceTrend.map(t => ({
                      name: `第${t.lesson}次`,
                      学生正确率: t.学生正确率,
                      班级最高: t.班级最高,
                      班级平均: t.班级平均,
                    }))} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                      <CartesianGrid {...GRID} />
                      <XAxis dataKey="name" tick={AXIS_TICK} />
                      <YAxis domain={[0, 100]} unit="%" tick={AXIS_TICK} />
                      <Tooltip contentStyle={tooltipStyle} labelStyle={TOOLTIP_LABEL} formatter={(value: number) => `${value}%`} />
                      <Legend wrapperStyle={LEGEND_STYLE_SM} />
                      <ReferenceLine y={85} stroke="#7aa88f" strokeDasharray="4 4"
                        label={{ value: '优秀 85%', fontSize: 10, fill: '#7aa88f', position: 'insideTopRight' }} />
                      <ReferenceLine y={60} stroke="#c39a5f" strokeDasharray="4 4"
                        label={{ value: '及格 60%', fontSize: 10, fill: '#c39a5f', position: 'insideBottomRight' }} />
                      <Line {...chartMotion} type="monotone" dataKey="班级最高" stroke={CHART_NEUTRAL} strokeWidth={2} dot={{ r: 3 }} />
                      <Line {...chartMotion} type="monotone" dataKey="班级平均" stroke={CHART_WARN} strokeWidth={2} dot={{ r: 3 }} />
                      <Line {...chartMotion} type="monotone" dataKey="学生正确率" stroke="#0a84ff" strokeWidth={2.5} dot={{ r: 4 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-2xl bg-white/70 backdrop-blur border border-black/5 p-4 shadow-sm">
                <p className="text-sm font-semibold text-slate-700 mb-3 flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[color:var(--brand)]" />各板块得分率趋势
                  <span className="text-xs font-normal text-slate-400">（已按大类归类：语法/词汇/阅读/听说/写作；断点＝该课次无此板块数据）</span>
                </p>
                <div style={{ height: 250 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={qtTrendData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                      <CartesianGrid {...GRID} />
                      <XAxis dataKey="name" tick={AXIS_TICK} />
                      <YAxis domain={[0, 100]} unit="%" tick={AXIS_TICK} />
                      <Tooltip contentStyle={tooltipStyle} labelStyle={TOOLTIP_LABEL} formatter={(v: number) => `${v}%`} />
                      <Legend wrapperStyle={LEGEND_STYLE_SM} />
                      <ReferenceLine y={85} stroke={CHART_GOOD} strokeDasharray="4 4" strokeWidth={1.6}
                        label={{ value: '优秀 85%', fontSize: 10.5, fill: CHART_GOOD, position: 'insideTopRight' }} />
                      {categories.map(c => (
                        <Line {...chartMotion} key={c.key} type="monotone" dataKey={c.name} stroke={c.color} strokeWidth={2.2} dot={{ r: 3.5 }} connectNulls />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* 题型得分率对比（本人 vs 班均）：与雷达图配对 —— 雷达看形状，这里看与班均的具体差距
                  并标出 85 优秀 / 60 及格 两条分档线；补上这一张后成绩总览为 2×2 对称布局 */}
              <div className="rounded-2xl bg-white/70 backdrop-blur border border-black/5 p-4 shadow-sm">
                <p className="text-sm font-semibold text-slate-700 mb-3 flex items-center gap-2">
                  <Target className="w-4 h-4 text-[color:var(--brand)]" />板块得分率对比
                  <span className="text-xs font-normal text-slate-400">（本人 vs 班级平均 · 按大类归类 · 绿=优秀85 黄=及格60）</span>
                </p>
                <div style={{ height: 250 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={qtCompareData} layout="vertical" margin={{ top: 8, right: 26, left: 4, bottom: 0 }}>
                      <CartesianGrid {...GRID} />
                      <XAxis type="number" domain={[0, 100]} unit="%" tick={AXIS_TICK_SM} />
                      <YAxis type="category" dataKey="name" width={84} tick={AXIS_TICK_SM} />
                      <Tooltip contentStyle={tooltipStyle} labelStyle={TOOLTIP_LABEL} formatter={(value: number) => `${value}%`} />
                      <Legend wrapperStyle={LEGEND_STYLE_SM} />
                      <ReferenceLine x={85} stroke="#7aa88f" strokeDasharray="4 4"
                        label={{ value: '优秀85', fontSize: 10, fill: '#7aa88f', position: 'top' }} />
                      <ReferenceLine x={60} stroke="#c39a5f" strokeDasharray="4 4"
                        label={{ value: '及格60', fontSize: 10, fill: '#c39a5f', position: 'bottom' }} />
                      <Bar {...chartMotion} dataKey="本人" fill="rgb(var(--brand-rgb) / 0.62)" radius={[0, 5, 5, 0]} barSize={11}>
                        <LabelList dataKey="本人" position="right" style={{ fontSize: 10.5, fill: '#334155', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }} formatter={(v: number) => `${v}%`} />
                      </Bar>
                      {/* 班均改黄色（2026-10-16 用户指定）：与品牌蓝形成最大对比 */}
                      <Bar {...chartMotion} dataKey="班均" fill="#6f9e86" radius={[0, 5, 5, 0]} barSize={11} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* 课次明细（时间线） */}
          <TabsContent value="detail" className="mt-4">
            <div className="max-h-[52vh] overflow-y-auto pr-1">
              {[...records].reverse().map(record => (
                <LessonTimelineCard key={record.id} record={record} lessonConfig={getLessonConfig(currentClassData.classId, record.lessonNumber)} />
              ))}
            </div>
          </TabsContent>

          {/* 校内成绩 */}
          <TabsContent value="school" className="space-y-4 mt-4">
            {schoolData.length === 0 ? (
              <div className="text-center py-10 text-slate-400">
                <School className="w-14 h-14 mx-auto mb-3" />
                <p>暂无校内成绩记录</p>
              </div>
            ) : (
              <>
                <div className="rounded-2xl bg-white/70 backdrop-blur border border-black/5 p-4 shadow-sm">
                  <p className="text-sm font-semibold text-slate-700 mb-3 flex items-center gap-2">
                    <School className="w-4 h-4 text-[color:var(--brand)]" />校内考试得分率走势
                  </p>
                  <div style={{ height: 220 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={schoolData}>
                        <CartesianGrid {...GRID} />
                        <XAxis dataKey="name" tick={AXIS_TICK} />
                        <YAxis domain={[0, 100]} tick={AXIS_TICK} />
                        <Tooltip contentStyle={tooltipStyle} labelStyle={TOOLTIP_LABEL} />
                        <Line {...chartMotion} type="monotone" dataKey="得分率" stroke="#8a7fae" strokeWidth={2.5} dot={{ r: 4, fill: '#8a7fae' }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                <div className="rounded-2xl bg-white/70 backdrop-blur border border-black/5 shadow-sm overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50/80 text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5 text-left font-medium">考试</th>
                        <th className="px-4 py-2.5 text-left font-medium">日期</th>
                        <th className="px-4 py-2.5 text-left font-medium">得分</th>
                        <th className="px-4 py-2.5 text-left font-medium">得分率</th>
                        <th className="px-4 py-2.5 text-left font-medium">班级排名</th>
                        <th className="px-4 py-2.5 text-left font-medium">年级排名</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...schoolData].reverse().map((s, i) => (
                        <tr key={i} className="border-t border-slate-100">
                          <td className="px-4 py-2.5 font-medium text-slate-700">{s.exam}</td>
                          <td className="px-4 py-2.5 text-slate-500">{s.name}</td>
                          <td className="px-4 py-2.5 tabular-nums">{s.score}/{s.totalScore}</td>
                          <td className="px-4 py-2.5">
                            <Badge variant="outline" className={`text-xs ${s.得分率 >= 80 ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : s.得分率 >= 60 ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>{s.得分率}%</Badge>
                          </td>
                          <td className="px-4 py-2.5">{s.classRank}</td>
                          <td className="px-4 py-2.5">{s.gradeRank}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
