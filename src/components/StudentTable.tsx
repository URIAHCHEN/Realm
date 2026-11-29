import { useState, useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import {Trash2, UserPlus, UserMinus, Download, AlertTriangle, Check, Plus, Camera, Settings2, X, BarChart3, Eraser, Copy } from 'lucide-react';
import { useDisplaySettings } from '@/hooks/useDisplaySettings';
import { isColumnVisible } from '@/lib/displaySettings';
import { computeCategoryWeakPoints, isQtWeak, isQtStrong } from '@/lib/weakPoints';
import { isAbsentRecord, isRecordedQuiz, isTransferIn, isTransferRecord, isQuizAssessed, transferDisplayLabel, TRANSFER_IN_LABEL, TRANSFER_OUT_LABEL } from '@/lib/attendance';
import { getLessonFullScore } from '@/lib/lessonFullScore';
import { DEFAULT_CLASS_PERFORMANCE_OPTIONS, DEFAULT_ATTENDANCE_OPTIONS, DEFAULT_HOMEWORK_OPTIONS, DEFAULT_LISTENING_OPTIONS } from '@/hooks/useClassData';
import { resolveOptionForDisplay } from '@/lib/optionMatch';
import { optionToneClass } from '@/lib/optionTone';
import { buildOralRatings, oralKey, oralToneClass, explainRating } from '@/lib/oralRating';
import { toast } from 'sonner';
import type { StudentRecord, LessonConfig, SeasonType, QuestionType, ClassStats, OralRatingConfig } from '@/types';

interface TransferCandidate { name: string; lessons: number[]; sourceIds: string[] }

interface StudentTableProps {
  classId?: string;
  lessonRoster: { enrolled: string[]; eligibleForLeaving: string[]; missing: string[]; hasEntries: boolean };
  transferCandidates: TransferCandidate[];
  onReviewTransfer: (candidate: TransferCandidate) => void;
  onAddTransferIn: (name: string) => void;
  students: string[];
  records: StudentRecord[];
  lessonConfig: LessonConfig;
  lessonNumber: number;
  getNickname: (name: string) => string;
  /** 共用 ClassStats 而非内联结构：新增字段（registeredCounts）时不必逐个组件改 */
  calculateClassStats: (records: StudentRecord[], questionTypes: QuestionType[], customFields?: LessonConfig['customFields']) => ClassStats;
  /** 口语等附加项的档位自动判定配置；缺省用默认档位（见 lib/oralRating） */
  oralRating?: OralRatingConfig;
  onUpdateRecord: (recordId: string, field: keyof StudentRecord, value: StudentRecord[keyof StudentRecord]) => void;
  onCreateRecord: (studentName: string, record: Partial<StudentRecord>) => void;
  onDeleteRecord: (recordId: string) => void;
  /** 打开「生成设置」对话框（字段/题型/显示配置） */
  /** 从第 N 课起移除这些学员（离班处理） */
  onRemoveStudentsFromLesson?: (names: string[], fromLesson: number) => void;
  onOpenConfig?: () => void;
  /** 一键删除所选学员本课次记录（含撤销） */
  onDeleteStudentRecords?: (studentNames: string[]) => void;
  onAddStudent: (studentName: string) => void;
  onRemoveStudent: (studentName: string) => void;
  onExportData: () => void;
  onExportExcel: () => void;
  onDeleteLessonRecords?: () => void;
  /** 清空某条记录的全部内容（保留考勤/学习轨迹），适合请假生 */
  onClearRecord?: (recordId: string) => void;
  /** 返回当前课次的学情公示 HTML（用于生成图片） */
  getPublicityHTML: () => string;
  onViewStudentAnalysis: (studentName: string) => void;
  /** 行悬停快捷操作：复制该生本课反馈（由 App 统一生成） */
  onCopyStudentFeedback?: (studentName: string) => void;
  /** 课次切换条（从左侧卡片并入表头，2026-10-24） */
  lessonBar?: React.ReactNode;
  /** 题型名 → 板块覆盖（与报告/反馈同口径） */
  qtCategoryOverrides?: Record<string, string>;
}

const seasons: { value: SeasonType; label: string; className: string }[] = [
  { value: '暑', label: '暑', className: 'season-summer' },
  { value: '秋', label: '秋', className: 'season-autumn' },
  { value: '寒', label: '寒', className: 'season-winter' },
  { value: '春', label: '春', className: 'season-spring' },
];

// 固定列默认标题（可被课次配置 columnLabels 覆盖）
const DEFAULT_COLUMN_LABELS: Record<string, string> = {
  seasons: '学习轨迹',
  attendance: '考勤',
  classPerformance: '课堂表现',
  homework: '课堂练习',
  listening: '课后任务',
  note: '备注',
  pass: '是否过关',
};

// Radix Select 不允许空字符串选项值：用哨兵值实现「清空为无」
const CLEAR_VALUE = '__clear__';
const CLEAR_ITEM = <SelectItem value={CLEAR_VALUE} className="text-[color:var(--ink-4)] italic">（清空）</SelectItem>;

// 分数色阶档位：按百分比分档
const heatClass = (pct: number): string => {
  if (pct >= 85) return '90';
  if (pct >= 70) return '75';
  if (pct >= 55) return '60';
  return '0';
};


// 选项颜色 → 单元格样式（浅色文字提亮为深灰保证可读）
function optionCellStyle(hex: string | undefined): CSSProperties | undefined {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return undefined;
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  const text = (0.299 * r + 0.587 * g + 0.114 * b) > 168 ? '#334155' : hex;
  return { background: hex + '24', color: text, borderColor: hex + '66' };
}

/** 成绩输入：自持文本以允许输入小数；提交为 number（支持 8.5 这类分值） */
function ScoreInput({ value, max, onCommit, className, placeholder, label, disabled }: {
  value?: number; label?: string; max?: number; disabled?: boolean; onCommit: (n: number) => void; className?: string; placeholder?: string;
}) {
  const [text, setText] = useState(() => (value !== undefined ? String(value) : ''));
  const [focused, setFocused] = useState(false);
  // 显示值：聚焦时用本地缓冲（输入即时可见），失焦时直接用记录值（无需 effect 同步，避免级联渲染）
  const shown = focused ? text : (value !== undefined ? String(value) : '');
  // 性能（2026-10-23）：原来每次按键都 onCommit → 整表重算 + 重排 + 落库，40 人×20 课次时每键 ~67ms。
  // 现在输入即时显示、落库防抖 260ms；失焦/卸载立即 flush，不丢数据。
  const pendingRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef(onCommit);
  // 渲染期不读写 ref（react-hooks/refs）：在 effect 里同步最新回调
  useEffect(() => { commitRef.current = onCommit; }, [onCommit]);
  const flush = () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    if (pendingRef.current != null) {
      const n = pendingRef.current;
      pendingRef.current = null;
      commitRef.current(n);
    }
  };
  useEffect(() => () => flush(), []);   // 卸载（切课次/切 tab）兜底落库

  const clamp = (n: number) => {
    if (isNaN(n)) return 0;
    let x = Math.max(0, n);
    if (max != null) x = Math.min(max, x);
    return Math.round(x * 100) / 100;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let raw = e.target.value.replace(/[^\d.]/g, '');
    const dot = raw.indexOf('.');
    if (dot !== -1) raw = raw.slice(0, dot + 1) + raw.slice(dot + 1).replace(/\./g, ''); // 仅保留一个小数点
    const entered = parseFloat(raw);
    const n = clamp(entered);
    // 超限/非法时把输入框同步成落库值：否则用户看到 12、实际存的是 10，短暂误导
    setText(Number.isNaN(entered) ? raw : (n !== entered ? String(n) : raw));
    pendingRef.current = Number.isFinite(entered) ? n : null;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, 260);
  };

  const handleBlur = () => {
    setFocused(false);
    if (text.trim() === '' || text.trim() === '.') {
      // 空文本区分两种情形：
      //  · 原本未录入 → 保持「未录入」，不提交（若提交 0，hasQuizScores 会把调出学生误判成调入并进统计）
      //  · 原本有分数、用户主动清空 → 仍按 0 分提交，保留原有的「清零」能力
      pendingRef.current = null;
      if (value !== undefined && value > 0) onCommit(0);
      setText('');
      return;
    }
    const n = clamp(parseFloat(text));
    setText(String(n));
    pendingRef.current = n;
    flush();   // 失焦立即落库
  };

  return (
    <Input
      type="text" inputMode="decimal" aria-label={label} placeholder={placeholder} value={shown}
      onFocus={() => { setText(value !== undefined ? String(value) : ''); setFocused(true); }}
      onChange={handleChange} onBlur={handleBlur}
      className={className}
      disabled={disabled}
    />
  );
}

/**
 * 行内备注输入（调课原因等自由文本）：2026-10-23
 * 原来 onChange 直接写库 → 每敲一个字都整表重算 + 重排 + 落库（40 人×20 课次时明显卡顿）。
 * 现在本地即时显示、400ms 防抖落库，失焦/卸载立即 flush。
 */
function NoteInput({ value, onCommit, placeholder, className }: {
  value: string; onCommit: (v: string) => void; placeholder?: string; className?: string;
}) {
  const [text, setText] = useState(value || '');
  const [focused, setFocused] = useState(false);
  const pendingRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef(onCommit);
  useEffect(() => { commitRef.current = onCommit; }, [onCommit]);
  const flush = () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    if (pendingRef.current != null) {
      const v = pendingRef.current;
      pendingRef.current = null;
      commitRef.current(v);
    }
  };
  useEffect(() => () => flush(), []);
  const shown = focused ? text : (value || '');
  return (
    <Input
      type="text" placeholder={placeholder} value={shown} className={className}
      onFocus={() => { setText(value || ''); setFocused(true); }}
      onChange={(e) => {
        const v = e.target.value;
        setText(v);
        pendingRef.current = v;
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(flush, 400);
      }}
      onBlur={() => { setFocused(false); flush(); }}
    />
  );
}

export function StudentTable({
  classId, students, records, lessonConfig, lessonNumber, getNickname, calculateClassStats, oralRating,
  lessonRoster, transferCandidates, onReviewTransfer, onAddTransferIn,
  onUpdateRecord, onCreateRecord, onDeleteRecord, onDeleteStudentRecords, onAddStudent, onRemoveStudent,
  onExportData, onExportExcel, onDeleteLessonRecords, onClearRecord, getPublicityHTML, onViewStudentAnalysis, onCopyStudentFeedback, lessonBar, qtCategoryOverrides,
  onRemoveStudentsFromLesson,
  onOpenConfig,
}: StudentTableProps) {
  const [newStudentName, setNewStudentName] = useState('');
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  // 「仅显示已选」学习轨迹模式下，临时展开某行以添加季度
  const [expandedSeasons, setExpandedSeasons] = useState<Set<string>>(new Set());
  // 批量操作状态
  const [selectedStudents, setSelectedStudents] = useState<Set<string>>(new Set());
  const [bulkField, setBulkField] = useState<'attendance' | 'homework' | 'listeningStatus' | 'listeningScore' | 'score'>('attendance');
  const [bulkValue, setBulkValue] = useState('');
  const [bulkQtId, setBulkQtId] = useState('');
  const { settings } = useDisplaySettings();
  // 列显隐 = 全局显示设置 ∩ 本课次隐藏列表（2026-10-24：支持"这一课不看课堂表现"这类按课次收列）
  const hiddenByLesson = lessonConfig.hiddenColumns || [];
  const col = (id: string) => isColumnVisible(settings, id) && !hiddenByLesson.includes(id);
  const customFields = useMemo(() => lessonConfig.customFields || [], [lessonConfig.customFields]);

  // 自动隐藏「本课无数据」的列：导入的表格没出现的题型/自定义列不再占位置。
  // 安全阀：若整节课所有题型都为空（例如新课次刚建、还没录分），则照常全部显示，
  // 否则会把录分入口也藏起来。
  const visibleQuestionTypes = useMemo(() => {
    const all = lessonConfig.questionTypes || [];
    if (!settings.autoHideEmptyColumns) return all;
    // 只看「本课次」的记录：用全班所有课次会让任意一课有分数就永隐藏不了（切换课次后状态残留）
    const lessonRecs = records.filter(r => r.lessonNumber === lessonNumber);
    if (lessonRecs.length === 0) return all;
    const nonEmpty = all.filter(qt => lessonRecs.some(r => Number.isFinite(r.scores?.[qt.id])));
    return nonEmpty.length > 0 ? nonEmpty : all;
    // 依赖必须含 lessonNumber：records 是全班所有课次的记录，切课次时其引用不变，
    // 少了它就会让「自动隐藏」停留在上一课次的结果（状态残留）。
  }, [settings.autoHideEmptyColumns, lessonConfig.questionTypes, records, lessonNumber]);

  const visibleCustomFields = useMemo(() => {
    if (!settings.autoHideEmptyColumns) return customFields;
    const lessonCfRecs = records.filter(r => r.lessonNumber === lessonNumber);
    if (lessonCfRecs.length === 0) return customFields;
    const hasValue = (cfId: string) => lessonCfRecs.some(r => {
      const v = r.customValues?.[cfId];
      if (v === undefined || v === null) return false;
      if (typeof v === 'number') return v !== 0;
      const t = String(v).trim();
      return t !== '' && t !== '0';
    });
    const nonEmpty = customFields.filter(cf => hasValue(cf.id));
    return nonEmpty.length > 0 ? nonEmpty : customFields;
    // 同上：切课次时 records 引用不变，必须把 lessonNumber 纳入依赖才能重算。
  }, [settings.autoHideEmptyColumns, customFields, records, lessonNumber]);

  // 自定义列标题（留空回退默认名）
  const columnLabel = (key: string) => {
    const custom = lessonConfig.columnLabels?.[key as keyof import('@/types').ColumnLabels];
    return (custom && custom.trim()) || DEFAULT_COLUMN_LABELS[key] || key;
  };

  const allSelected = students.length > 0 && students.every(s => selectedStudents.has(s));
  const someSelected = selectedStudents.size > 0;

  const toggleSelectAll = () => {
    setSelectedStudents(allSelected ? new Set() : new Set(students));
  };

  const toggleSelect = (studentName: string) => {
    setSelectedStudents(prev => {
      const next = new Set(prev);
      if (next.has(studentName)) next.delete(studentName);
      else next.add(studentName);
      return next;
    });
  };

  // 为单个学生设置字段（无记录则先创建）
  const setFieldFor = (studentName: string, patch: Partial<StudentRecord>) => {
    const record = getStudentRecord(studentName);
    if (record) {
      Object.entries(patch).forEach(([field, value]) => onUpdateRecord(record.id, field as keyof StudentRecord, value));
    } else {
      onCreateRecord(studentName, { studentName, lessonNumber, ...patch });
    }
  };

  // 批量应用（多选行）
  const handleApplyBulk = () => {
    if (!someSelected) return;
    const list = students.filter(s => selectedStudents.has(s));
    let applied = list.length;
    if (bulkField === 'attendance' || bulkField === 'homework' || bulkField === 'listeningStatus') {
      const field = bulkField === 'attendance' ? 'attendance' : bulkField === 'homework' ? 'homeworkStatus' : 'listeningStatus';
      list.forEach(s => setFieldFor(s, { [field]: bulkValue } as Partial<StudentRecord>));
    } else if (bulkField === 'listeningScore') {
      // 与单格 ScoreInput 相同的 clamp 口径：[0, 100]，两位小数
      const raw = parseFloat(bulkValue);
      const val = Number.isFinite(raw) ? Math.round(Math.max(0, Math.min(100, raw)) * 100) / 100 : 0;
      list.forEach(s => setFieldFor(s, { listeningScore: val, listeningStatus: '具体分数' }));
    } else if (bulkField === 'score') {
      if (!bulkQtId) { toast.error('请先选择要设置的题型'); return; }
      const raw = parseFloat(bulkValue);
      if (!Number.isFinite(raw)) { toast.error('请输入有效分数'); return; }
      const qt = (lessonConfig.questionTypes || []).find(q => q.id === bulkQtId);
      const cap = qt?.fullScore;
      // 与单格输入一致：钳制到 [0, 题型满分]，避免负数/超满分混入统计
      const val = Math.round(Math.max(0, cap != null ? Math.min(cap, raw) : raw) * 100) / 100;
      const targets = list.filter(name => {
        const record = getStudentRecord(name);
        return !record || (!isAbsentRecord(record) && (qt?.excludeFromTotal || isQuizAssessed(record, lessonConfig)));
      });
      applied = targets.length;
      targets.forEach(s => {
        const record = getStudentRecord(s);
        const newScores = { ...(record?.scores || {}), [bulkQtId]: val };
        setFieldFor(s, { scores: newScores });
      });
    }
    if (!applied) toast.info('所选学员本课没有可登记的该项分数');
    else toast.success(`已批量更新 ${applied} 名学员${applied < list.length ? `，跳过 ${list.length - applied} 名` : ''}`);
  };

  // 性能：stats 与学号->记录映射用 useMemo 缓存，避免每次渲染（含批量选择、
  // 弹窗开关等无关状态的更新）都重算全班统计与 O(n²) 线性查找
  const lessonRecords = useMemo(
    () => records.filter(r => r.lessonNumber === lessonNumber),
    [records, lessonNumber]
  );
  const stats = useMemo(
    () => calculateClassStats(lessonRecords, lessonConfig.questionTypes, lessonConfig.customFields),
    [lessonRecords, lessonConfig.questionTypes, lessonConfig.customFields, calculateClassStats]
  );

  // 口语等附加项的档位自动判定：一次算好「本课次全班 × 各附加项」，行渲染时直接查表。
  // 判定口径唯一实现见 lib/oralRating —— 固定分数线定基础档，再按班均相对位置微调一档；
  // 未登记与请假/缺勤一律不判定（残留 0 分被评成「再加油💪」是误导）。
  const oralRatings = useMemo(() => {
    const optionalQts = (lessonConfig.questionTypes || []).filter(qt => qt.excludeFromTotal);
    const fullScoreById = new Map(optionalQts.map(qt => [qt.id, qt.fullScore]));
    // qtIds 为空时 buildOralRatings 直接返回空表，无需额外分支
    return buildOralRatings(
      lessonRecords,
      optionalQts.map(qt => qt.id),
      (qtId) => fullScoreById.get(qtId) || 0,
      oralRating
    );
  }, [lessonRecords, lessonConfig.questionTypes, oralRating]);

  const recordByKey = useMemo(() => {
    const m = new Map<string, StudentRecord>();
    records.forEach(r => {
      if (r.lessonNumber === lessonNumber) m.set(r.studentName, r);
    });
    return m;
  }, [records, lessonNumber]);

  const getStudentRecord = (studentName: string): StudentRecord | undefined => {
    return recordByKey.get(studentName);
  };

  // 薄弱项（按板块、得分率口径）
  // 薄弱项只分析小测科目：附加项（如口语得分，不计入总分）不参与
  const getWeakPoints = (record: StudentRecord) =>
    computeCategoryWeakPoints(
      record,
      (lessonConfig.questionTypes || []).filter(qt => !qt.excludeFromTotal),
      stats.avgScores,
      undefined,
      stats.registeredCounts,
      qtCategoryOverrides
    );

  // —— 列排序：姓名（按姓氏拼音）/ 排名 / 总分 / 正确率 / 各题型分数；点击表头 升→降→取消 ——
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const collator = useMemo(() => new Intl.Collator('zh-Hans-CN-u-co-pinyin', { sensitivity: 'base' }), []);
  const toggleSort = (key: string) => {
    if (sortKey !== key) { setSortKey(key); setSortDir('asc'); }
    else if (sortDir === 'asc') { setSortDir('desc'); }
    else { setSortKey(null); setSortDir('asc'); }
  };
  const sortValueOf = (name: string, key: string): string | number => {
    if (key === 'name') return name;
    const r = recordByKey.get(name);
    if (key === 'rank') {
      if (r?.rank) return r.rank;
      // 无排名的学员：任何方向都排在末尾
      return sortDir === 'asc' ? Number.MAX_SAFE_INTEGER : Number.MIN_SAFE_INTEGER;
    }
    if (key === 'total') return r?.totalScore || 0;
    if (key === 'rate') return r?.correctRate || 0;
    if (key.startsWith('qt:')) return r?.scores?.[key.slice(3)] || 0;
    return 0;
  };
  const orderedStudents = useMemo(() => {
    if (!sortKey) return students;
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...students].sort((a, b) => {
      const va = sortValueOf(a, sortKey);
      const vb = sortValueOf(b, sortKey);
      if (typeof va === 'string' || typeof vb === 'string') return collator.compare(String(va), String(vb)) * dir;
      return (va - vb) * dir;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [students, sortKey, sortDir, recordByKey]);

  // 渐进式渲染（2026-10-23）：整表一次性挂载在 60 人班要 ~490ms（每行 4 个下拉）。
  // 先渲染首屏 14 行（立即可录分），其余每 80ms 补 16 行，60 人约 0.4s 内补齐，最终 DOM 一致。
  const [rowLimit, setRowLimit] = useState(14);
  useEffect(() => { setRowLimit(14); }, [lessonNumber]);
  useEffect(() => {
    if (rowLimit >= orderedStudents.length) return;
    const id = setTimeout(() => setRowLimit(n => Math.min(n + 16, orderedStudents.length)), 80);
    return () => clearTimeout(id);
  }, [rowLimit, orderedStudents.length]);
  const visibleStudents = rowLimit >= orderedStudents.length ? orderedStudents : orderedStudents.slice(0, rowLimit);
  const sortCaret = (key: string) =>
    sortKey === key ? <span className="ml-0.5 font-bold" style={{ color: 'var(--brand)' }}>{sortDir === 'asc' ? '↑' : '↓'}</span> : null;

  const handleSeasonToggle = (studentName: string, season: SeasonType) => {
    const record = getStudentRecord(studentName);
    const currentSeasons = record?.seasons || [];
    const newSeasons = currentSeasons.includes(season) ? currentSeasons.filter(s => s !== season) : [...currentSeasons, season];
    if (record) onUpdateRecord(record.id, 'seasons', newSeasons);
    else onCreateRecord(studentName, { studentName, lessonNumber, seasons: newSeasons });
  };

  const handleAttendanceChange = (studentName: string, value: string) => {
    const record = getStudentRecord(studentName);
    if (record) onUpdateRecord(record.id, 'attendance', value);
    else onCreateRecord(studentName, { studentName, lessonNumber, attendance: value });
  };

  const handleClassPerformanceChange = (studentName: string, value: string) => {
    const record = getStudentRecord(studentName);
    if (record) onUpdateRecord(record.id, 'classPerformance', value);
    else onCreateRecord(studentName, { studentName, lessonNumber, classPerformance: value });
  };

  // 四组下拉选项（配置为空时回退默认集，避免空下拉）
  const attendanceOpts = useMemo(() => {
    const configured = lessonConfig.attendanceOptions?.length ? lessonConfig.attendanceOptions : DEFAULT_ATTENDANCE_OPTIONS;
    return [...new Set([...configured.filter(option => !/调入|调出/.test(option)), TRANSFER_IN_LABEL, TRANSFER_OUT_LABEL])];
  }, [lessonConfig.attendanceOptions]);
  const classPerfOpts = useMemo(
    () => (lessonConfig.classPerformanceOptions?.length ? lessonConfig.classPerformanceOptions : DEFAULT_CLASS_PERFORMANCE_OPTIONS),
    [lessonConfig.classPerformanceOptions]
  );
  const homeworkOpts = useMemo(
    () => (lessonConfig.homeworkOptions?.length ? lessonConfig.homeworkOptions : DEFAULT_HOMEWORK_OPTIONS),
    [lessonConfig.homeworkOptions]
  );
  const listeningOpts = useMemo(
    () => (lessonConfig.listeningOptions?.length ? lessonConfig.listeningOptions : DEFAULT_LISTENING_OPTIONS),
    [lessonConfig.listeningOptions]
  );

  // 选项颜色标记：按组（attendance/classPerformance/homework/listening/cf:<id>）+ 选项文本取色
  const optStyleOf = (group: string, value: string | undefined) =>
    optionCellStyle(value ? lessonConfig.optionColors?.[group]?.[value] : undefined);
  // Select 哨兵值 → 空串（取消选择）
  const unwrapClear = (v: string) => (v === CLEAR_VALUE ? '' : v);

  const handleHomeworkChange = (studentName: string, value: string) => {
    const record = getStudentRecord(studentName);
    if (record) onUpdateRecord(record.id, 'homeworkStatus', value);
    else onCreateRecord(studentName, { studentName, lessonNumber, homeworkStatus: value });
  };

  const handleListeningChange = (studentName: string, value: string) => {
    const record = getStudentRecord(studentName);
    if (record) {
      onUpdateRecord(record.id, 'listeningStatus', value);
      if (value === '具体分数') onUpdateRecord(record.id, 'listeningScore', record.listeningScore || 0);
    } else {
      onCreateRecord(studentName, { studentName, lessonNumber, listeningStatus: value, listeningScore: 0 });
    }
  };

  const handleListeningScoreChange = (studentName: string, value: number) => {
    const record = getStudentRecord(studentName);
    if (record) onUpdateRecord(record.id, 'listeningScore', value);
    else onCreateRecord(studentName, { studentName, lessonNumber, listeningScore: value, listeningStatus: '具体分数' });
  };

  const handleAdjustReasonChange = (studentName: string, value: string) => {
    const record = getStudentRecord(studentName);
    if (record) onUpdateRecord(record.id, 'adjustReason', value);
  };

  const handleScoreChange = (studentName: string, questionTypeId: string, value: number) => {
    const record = getStudentRecord(studentName);
    const newScores = { ...(record?.scores || {}), [questionTypeId]: value };
    if (record) onUpdateRecord(record.id, 'scores', newScores);
    else onCreateRecord(studentName, { studentName, lessonNumber, scores: newScores });
  };

  // 自定义列（选项/分数）写入
  const handleCustomChange = (studentName: string, fieldId: string, value: string | number) => {
    const record = getStudentRecord(studentName);
    const next = { ...(record?.customValues || {}), [fieldId]: value };
    if (record) onUpdateRecord(record.id, 'customValues', next);
    else onCreateRecord(studentName, { studentName, lessonNumber, customValues: next });
  };

  const handleDeleteRecord = (studentName: string) => {
    const record = getStudentRecord(studentName);
    if (record) onDeleteRecord(record.id);
  };

  const handleAddStudent = (temporary = false) => {
    if (newStudentName.trim()) {
      if (temporary) onAddTransferIn(newStudentName.trim());
      else onAddStudent(newStudentName.trim());
      setNewStudentName('');
      setShowAddDialog(false);
    }
  };


  

  // 生成公示图片：离屏渲染学情公示模板 HTML 后截屏，避免截屏实时表格时
  // 0 宽渐变数据条导致 html2canvas createPattern 报错（InvalidStateError）
  const handleGenerateImage = async () => {
    let container: HTMLDivElement | null = null;
    try {
      toast.info('正在生成公示图片...');
      container = document.createElement('div');
      // 离屏放置：宽度固定保证排版，不产生 0 尺寸渐变元素
      container.style.cssText = 'position:fixed;left:-20000px;top:0;width:max-content;z-index:-1;opacity:1;pointer-events:none;';
      container.innerHTML = getPublicityHTML();
      document.body.appendChild(container);
      // 等待 DOM 渲染与字体加载
      await new Promise(r => setTimeout(r, 400));
      const target = (container.querySelector('.container') as HTMLElement) || (container.firstElementChild as HTMLElement);
      // html2canvas 约 200KB，仅在点击「生成图片」时按需加载
      const html2canvas = (await import('html2canvas')).default;
      const canvas = await html2canvas(target, { backgroundColor: '#ffffff', scale: 2, useCORS: true, logging: false, width: target.offsetWidth, height: target.offsetHeight });
      const link = document.createElement('a');
      link.download = `学情公示_第${lessonNumber}课_${new Date().toISOString().split('T')[0]}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
      toast.success('公示图片已生成！');
    } catch (error) {
      toast.error('图片生成失败：' + error);
    } finally {
      container?.remove();
    }
  };

  const fullScore = getLessonFullScore(lessonConfig);
  // 统计口径：请假/缺勤学员一律不计入班级整体正确率（与平均分口径一致）
  // 只按"是否请假/缺勤"排除：出勤学员的真实 0 分要计入班级正确率，
  // 否则与同表班均口径不一致（0 分进了班均却没进正确率 → 正确率虚高）
  const missingNames = lessonRoster.missing;
  const namesForLeaving = lessonRoster.eligibleForLeaving.filter(name => selectedStudents.has(name));
  const noticeKey = `missingRecordsNotice:${classId ?? 'none'}:${lessonNumber}`;
  const [noticeDismissed, setNoticeDismissed] = useState(() => {
    try { return sessionStorage.getItem(noticeKey) === '1'; } catch { return false; }
  });
  const dismissMissingNotice = () => {
    setNoticeDismissed(true);
    try { sessionStorage.setItem(noticeKey, '1'); } catch { /* ignore */ }
  };

  /** 负面评价关键词（未完成/请假/迟到/缺勤/未交…）—— 表格里要高亮出来，避免被忽略 */
  const NEG_OPT_RE = /未完成|未交|未做|未带|没带|没做|请假|缺勤|缺席|迟到|补交|不合格|未参与/;
  const isNegOpt = (v?: string | null) => !!v && NEG_OPT_RE.test(String(v));

  const statsRateRecords = lessonRecords.filter(r => isRecordedQuiz(r, lessonConfig));
  const classRate = statsRateRecords.length > 0
    ? statsRateRecords.reduce((s, r) => s + r.correctRate, 0) / statsRateRecords.length
    : 0;
  const canApplyBulk = someSelected && (
    bulkField === 'score'
      ? bulkQtId !== '' && bulkValue !== ''
      : bulkValue !== ''
  );

  return (
    <Card className="liquid-glass-card">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <CardTitle className="text-xl flex items-center gap-2 text-[color:var(--ink)]">
            学情记录表
            <Badge variant="secondary" className="text-base bg-[rgb(var(--brand-rgb)/0.12)] text-[color:var(--brand)] border border-[rgb(var(--brand-rgb)/0.2)]">第{lessonNumber}课</Badge>
          </CardTitle>
          <div className="ops-capsule flex gap-2 flex-wrap">
            <Button onClick={onOpenConfig} variant="outline" size="sm" title="课次配置 / 字段 / 显示样式" className="gap-2 rounded-[var(--r-md)] border-[rgb(var(--brand-rgb)/0.25)] text-[color:var(--brand)] hover:bg-[rgb(var(--brand-rgb)/0.06)]">
              <Settings2 className="w-4 h-4" /><span className="hidden sm:inline">课次配置</span>
            </Button>
            <Button onClick={handleGenerateImage} variant="outline" size="sm" title="生成公示图片" className="gap-2 rounded-[var(--r-md)] border-[rgb(var(--brand-rgb)/0.25)] text-[color:var(--brand)] hover:bg-[rgb(var(--brand-rgb)/0.06)]">
              <Camera className="w-4 h-4" /><span className="hidden sm:inline">生成图片</span>
            </Button>
            <Button onClick={onExportExcel} variant="outline" size="sm" title="导出 Excel" className="gap-2 rounded-[var(--r-md)] border-[rgb(var(--brand-rgb)/0.25)] text-[color:var(--brand)] hover:bg-[rgb(var(--brand-rgb)/0.06)]">
              <Download className="w-4 h-4" /><span className="hidden sm:inline">导出 Excel</span>
            </Button>
            {onDeleteLessonRecords && (
              confirmClear ? (
                <span className="inline-flex items-center gap-1">
                  <Button size="sm" className="h-8 gap-1 rounded-[var(--r-md)] bg-rose-500 hover:bg-rose-600 text-white"
                    onClick={() => { onDeleteLessonRecords(); setConfirmClear(false); }}>
                    <Check className="w-4 h-4" />确认删除
                  </Button>
                  <Button size="sm" variant="ghost" className="h-8 rounded-[var(--r-md)]" onClick={() => setConfirmClear(false)}>取消</Button>
                </span>
              ) : (
                <Button variant="outline" size="sm" className="gap-2 h-8 rounded-[var(--r-md)] border-[#d92c20]/30 text-[#d92c20] hover:bg-[#d92c20]/10"
                  onClick={() => setConfirmClear(true)} title="删除本课全部记录与课次配置（可撤销；删除后该课次可重新新增）">
                  <Trash2 className="w-4 h-4" /><span className="hidden sm:inline">删除本课</span>
                </Button>
              )
            )}
          </div>
        </div>
        {lessonBar && <div className="mt-3">{lessonBar}</div>}
      </CardHeader>
      <CardContent>
      {transferCandidates.length > 0 && (
        <section aria-label="多次调入核对" className="mb-3 rounded-xl border border-[rgb(var(--brand-rgb)/0.22)] bg-[rgb(var(--brand-rgb)/0.05)] px-4 py-3">
          <p className="text-sm font-semibold">多次调入，是否需要转班？</p>
          <ul className="mt-2 max-h-48 space-y-2 overflow-auto">
            {transferCandidates.map(candidate => (
              <li key={candidate.name} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{getNickname(candidate.name)} · 调入 {candidate.lessons.length} 次
                  <span className="ml-2 text-xs text-muted-foreground">第 {candidate.lessons.join('、')} 课</span>
                </span>
                {candidate.sourceIds.length ? (
                  <Button size="sm" variant="outline" onClick={() => onReviewTransfer(candidate)}
                    aria-label={`核对 ${getNickname(candidate.name)} 的转班`}>核对转班</Button>
                ) : <span className="text-xs text-muted-foreground">未匹配到原班，仍按临时调入记录</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
        {students.length === 0 ? (
          <div className="empty-general">
            <span className="empty-ico"><UserPlus className="w-6 h-6" /></span>
            <div className="empty-t">还没有学员</div>
            <div className="empty-d">添加学生后即可录入考勤、作业与入门测成绩。</div>
            <Button onClick={() => setShowAddDialog(true)} className="ios-button mt-1"><UserPlus className="w-4 h-4" />添加学员</Button>
          </div>
        ) : (
          <>
            {/* 批量操作工具栏（2026-10-11 精简：移除与「班级管理」重复的添加学员、与批量设置重复的
                「全班一键考勤」行——用表头全选框 + 批量设置即可覆盖；批量设置行上移为唯一一行） */}
            <div className="mb-3 p-3 rounded-xl bg-gradient-to-r from-[rgb(var(--brand-rgb)/0.06)] to-[rgb(var(--brand-rgb)/0.12)] border border-[rgb(var(--brand-rgb)/0.15)]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-slate-600 flex items-center gap-1.5">
                  批量设置
                  {someSelected && (
                    <Badge className="bg-[rgb(var(--brand-rgb)/0.15)] text-[color:var(--brand)] border-0">已选 {selectedStudents.size} 人</Badge>
                  )}
                </span>
                {someSelected && (
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-slate-400 hover:text-slate-600" onClick={() => { setSelectedStudents(new Set()); setConfirmDeleteSelected(false); }}>
                      <X className="w-3 h-3" />清除选择
                    </Button>
                )}
                <Select value={bulkField} onValueChange={(v) => { setBulkField(v as typeof bulkField); setBulkValue(''); setBulkQtId(''); }}>
                  <SelectTrigger className="w-32 h-8 text-sm bg-white/80"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="attendance">考勤状态</SelectItem>
                    <SelectItem value="homework">作业状态</SelectItem>
                    <SelectItem value="listeningStatus">课后任务状态</SelectItem>
                    <SelectItem value="listeningScore">课后任务分数</SelectItem>
                    <SelectItem value="score">题型分数</SelectItem>
                  </SelectContent>
                </Select>
                {bulkField === 'attendance' && (
                  <Select value={bulkValue} onValueChange={setBulkValue}>
                    <SelectTrigger className="w-32 h-8 text-sm bg-white/80"><SelectValue placeholder="选择状态" /></SelectTrigger>
                    <SelectContent>{attendanceOpts.map(opt => <SelectItem key={opt} value={opt}>{opt}</SelectItem>)}</SelectContent>
                  </Select>
                )}
                {bulkField === 'homework' && (
                  <Select value={bulkValue} onValueChange={setBulkValue}>
                    <SelectTrigger className="w-32 h-8 text-sm bg-white/80"><SelectValue placeholder="选择状态" /></SelectTrigger>
                    <SelectContent>{homeworkOpts.map(opt => <SelectItem key={opt} value={opt}>{opt}</SelectItem>)}</SelectContent>
                  </Select>
                )}
                {bulkField === 'listeningStatus' && (
                  <Select value={bulkValue} onValueChange={setBulkValue}>
                    <SelectTrigger className="w-32 h-8 text-sm bg-white/80"><SelectValue placeholder="选择状态" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="未完成">未完成</SelectItem>
                      <SelectItem value="未加入">未加入</SelectItem>
                      <SelectItem value="具体分数">具体分数</SelectItem>
                    </SelectContent>
                  </Select>
                )}
                {bulkField === 'listeningScore' && (
                  <Input type="number" min={0} max={100} placeholder="分数" value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} className="w-24 h-8 text-sm" />
                )}
                {bulkField === 'score' && (
                  <>
                    <Select value={bulkQtId} onValueChange={setBulkQtId}>
                      <SelectTrigger className="w-36 h-8 text-sm bg-white/80"><SelectValue placeholder="选择题型" /></SelectTrigger>
                      <SelectContent>{(lessonConfig.questionTypes || []).map(qt => <SelectItem key={qt.id} value={qt.id}>{qt.name}</SelectItem>)}</SelectContent>
                    </Select>
                    <Input type="number" min={0} placeholder="分数" value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} className="w-24 h-8 text-sm" />
                  </>
                )}
                <Button
                  size="sm"
                  className="h-8 gap-1.5 ios-button"
                  disabled={!canApplyBulk}
                  onClick={handleApplyBulk}
                  title={canApplyBulk
                    ? '把上方填写的值应用到勾选学员'
                    : !someSelected
                      ? '先勾选学员左侧的复选框'
                      : bulkField === 'score' && !bulkQtId
                        ? '再选择要填写的题型'
                        : '先在上方输入要填写的值或状态'}
                >
                  <Check className="w-4 h-4" />应用到选中
                </Button>
                {/* 离班处理：名单里有、本次课表里没有的学员，从这里移除（历史课次记录保留） */}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 border-rose-200 text-rose-700 hover:bg-rose-50"
                  disabled={namesForLeaving.length === 0}
                  title="移除选中的在读学员，保留过往历史及调课记录"
                  onClick={() => {
                    const names = namesForLeaving;
                    const msg = '将从「第 ' + lessonNumber + ' 课」起移除 ' + names.length + ' 位学员：\n\n'
                      + names.join('、') + '\n\n'
                      + '· 删除他们在本课次及之后的普通学情记录，调课记录保留\n'
                      + '· 从班级名单移除（之后新增课次不会再自动为 TA 建记录）\n'
                      + '· 之前课次的历史记录与统计保持不变\n\n确认移除？';
                    if (window.confirm(msg)) onRemoveStudentsFromLesson?.(names, lessonNumber);
                  }}>
                  <UserMinus className="w-4 h-4" />从本课次起移除
                </Button>
                {onDeleteStudentRecords && someSelected && (
                  confirmDeleteSelected ? (
                    <span className="inline-flex items-center gap-1">
                      <Button size="sm" className="h-8 gap-1 rounded-[var(--r-md)] bg-rose-500 hover:bg-rose-600 text-white"
                        onClick={() => {
                          onDeleteStudentRecords(students.filter(s => selectedStudents.has(s)));
                          setConfirmDeleteSelected(false);
                          setSelectedStudents(new Set());
                        }}>
                        <Check className="w-4 h-4" />确认删除
                      </Button>
                      <Button size="sm" variant="ghost" className="h-8 rounded-[var(--r-md)]" onClick={() => setConfirmDeleteSelected(false)}>取消</Button>
                    </span>
                  ) : (
                    <Button variant="outline" size="sm" className="h-8 gap-1.5 rounded-[var(--r-md)] border-[#ff3b30]/30 text-[#ff3b30] hover:bg-[#ff3b30]/10"
                      onClick={() => setConfirmDeleteSelected(true)} title="删除所选学员本课记录（可撤销）">
                      <Trash2 className="w-4 h-4" />删除所选记录
                    </Button>
                  )
                )}
              </div>
            </div>
            <div className="bg-white rounded-xl p-4">
              <div className="h-[600px] border rounded-lg overflow-auto">
      {/* 先提醒补录；老师确认后才从本课起离班。 */}
      {lessonRoster.hasEntries && !noticeDismissed && missingNames.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-amber-800">
              有 {missingNames.length} 位学员本课次没有记录
            </p>
            <p className="text-xs text-amber-700 mt-0.5 truncate">
              {missingNames.join('、')} —— 若已离班，请勾选后点「从本课次起移除」；若只是未录，请直接补录。
            </p>
          </div>
          <Button size="sm" variant="outline" className="h-8 gap-1.5 border-amber-300 text-amber-800 hover:bg-amber-100"
            onClick={() => { setSelectedStudents(new Set(missingNames)); }}>
            选中这些学员
          </Button>
          <Button size="sm" variant="ghost" className="h-8 text-amber-700"
            onClick={dismissMissingNotice}>
            本课次不再提示
          </Button>
        </div>
      )}
                {/* 直接用原生 table（不套 ui/Table 的 overflow-x 容器），让外层 h-[600px] 成为唯一滚动口，
                    使 thead 吸顶与 .class-stats-row 吸底同时生效且横向滚动列对齐 */}
                <table className="w-full caption-bottom text-sm border-separate data-table" style={{ borderSpacing: 0 }}>
                  <TableHeader className="sticky top-0 z-20 bg-[#f5f6f8] [&_tr]:border-b [&_tr]:border-slate-200">
                    <TableRow>
                      <TableHead className="w-10 text-center">
                        <Checkbox checked={allSelected && students.length > 0} onCheckedChange={toggleSelectAll} aria-label="全选" className="translate-y-[2px]" />
                      </TableHead>
                      <TableHead aria-sort={sortKey === 'rank' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className="w-14 text-[13px] font-semibold tracking-wide text-slate-500" title="点击排序（升→降→取消）">
                        <button type="button" onClick={() => toggleSort('rank')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSort('rank'); } }} className="inline-flex items-center gap-0.5 w-full justify-center rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--brand-rgb)/0.5)]">排名{sortCaret('rank')}</button>
                      </TableHead>
                      <TableHead aria-sort={sortKey === 'name' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className="w-20 text-[13px] font-semibold tracking-wide text-slate-500" title="按姓氏拼音排序（升→降→取消）">
                        <button type="button" onClick={() => toggleSort('name')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSort('name'); } }} className="inline-flex items-center gap-0.5 w-full justify-center rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--brand-rgb)/0.5)]">姓名{sortCaret('name')}</button>
                      </TableHead>
                      {col('seasons') && <TableHead className="w-[100px] text-center text-[13px] font-semibold tracking-wide text-slate-500">{columnLabel('seasons')}</TableHead>}
                      {col('attendance') && <TableHead className="w-24 text-center text-[13px] font-semibold tracking-wide text-slate-500">{columnLabel('attendance')}</TableHead>}
                      {col('classPerformance') && <TableHead className="w-24 text-center text-[13px] font-semibold tracking-wide text-slate-500">{columnLabel('classPerformance')}</TableHead>}
                      {col('homework') && <TableHead className="w-24 text-center text-[13px] font-semibold tracking-wide text-slate-500">{columnLabel('homework')}</TableHead>}
                      {col('listening') && <TableHead className="w-24 text-center text-[13px] font-semibold tracking-wide text-slate-500">{columnLabel('listening')}</TableHead>}
                      {col('scores') && visibleQuestionTypes.map(qt => (
                        <TableHead key={qt.id} aria-sort={sortKey === `qt:${qt.id}` ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className="min-w-[64px] text-center text-[13px] font-semibold tracking-wide text-slate-500 whitespace-nowrap" title={`${qt.name}${qt.category ? ' · ' + qt.category : ''}｜点击按该题型分数排序`}>
                          <button type="button" onClick={() => toggleSort(`qt:${qt.id}`)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSort(`qt:${qt.id}`); } }} className="inline-flex items-center gap-0.5 w-full justify-center rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--brand-rgb)/0.5)]">{qt.name}{sortCaret(`qt:${qt.id}`)}</button>
                        </TableHead>
                      ))}
                      {visibleCustomFields.map(cf => <TableHead key={cf.id} className="min-w-20 text-center text-[13px] font-semibold tracking-wide text-slate-500 whitespace-nowrap" title={cf.name}>{cf.name}{cf.kind === 'number' && cf.fullScore ? <span className="text-[color:var(--ink-4)]"> ({cf.fullScore})</span> : null}</TableHead>)}
                      <TableHead aria-sort={sortKey === 'total' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className="w-16 text-center text-[13px] font-semibold tracking-wide text-slate-500" title="点击排序（升→降→取消）">
                        <button type="button" onClick={() => toggleSort('total')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSort('total'); } }} className="inline-flex items-center gap-0.5 w-full justify-center rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--brand-rgb)/0.5)]">总分{sortCaret('total')}</button>
                      </TableHead>
                      {col('correctRate') && (
                        <TableHead aria-sort={sortKey === 'rate' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className="w-16 text-center text-[13px] font-semibold tracking-wide text-slate-500" title="点击排序（升→降→取消）">
                          <button type="button" onClick={() => toggleSort('rate')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSort('rate'); } }} className="inline-flex items-center gap-0.5 w-full justify-center rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--brand-rgb)/0.5)]">正确率{sortCaret('rate')}</button>
                        </TableHead>
                      )}
                      {col('correctRate') && <TableHead className="w-20 text-center text-[13px] font-semibold tracking-wide text-slate-500">{columnLabel('pass')}</TableHead>}
                      {col('weakPoints') && <TableHead className="min-w-[150px] text-[13px] font-semibold tracking-wide text-slate-500">薄弱项</TableHead>}
                      {col('note') && <TableHead className="w-24 text-[13px] font-semibold tracking-wide text-slate-500">{columnLabel('note')}</TableHead>}
                      {col('actions') && <TableHead className="w-44 text-center text-[13px] font-semibold tracking-wide text-slate-500">操作</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleStudents.map((studentName) => {
                      const record = getStudentRecord(studentName);
                      // 本次课未在读（请假/缺勤/调课-调出）：分数与判定列显示 "-"，且不参与任何计算
                      // 不显示分数、不进小测计算的情形（统一渲染 -）：
                      //  · 请假/缺勤 → 整行都不评
                      //  · 调课-调出（无小测数据）→ 小测不评（成绩以原班级为准），但作业/口头照常
                      //  · 调课-调入（有小测数据，2026-10-16 新增）→ **正常显示分数并参与统计**
                      //  · 本课次尚无记录（中途新加入的学员）→ 不能显示成 0 分
                      const enrolledAbsent = !!record && isAbsentRecord(record);
                      const transferred = !!record && isTransferRecord(record);
                      const transferIn = !!record && isTransferIn(record, lessonConfig);
                      const noRecord = !record;
                      const quizDash = !record || !isRecordedQuiz(record, lessonConfig);
                      const weakPoints = record && !quizDash ? getWeakPoints(record) : [];
                      const totalScore = record?.totalScore || 0;
                      const correctRate = record?.correctRate || 0;
                      // 下拉展示取值：把导入/历史里的非标准文本对齐到配置选项，匹配不到则原样显示
                      const attendanceDisplay = resolveOptionForDisplay(record?.attendance, attendanceOpts);
                      // 调课按规则显示为「调入 ↩️ / 调出 ➡️」（2026-10-16 用户指定；只改显示不改存储）
                      const transferLabel = transferred && record ? transferDisplayLabel(record, lessonConfig) : '';
                      const attendanceShown = transferLabel || attendanceDisplay.value;
                      const classPerfDisplay = resolveOptionForDisplay(record?.classPerformance, classPerfOpts);
                      const homeworkDisplay = resolveOptionForDisplay(record?.homeworkStatus, homeworkOpts);
                      const listeningDisplay = resolveOptionForDisplay(
                        record?.listeningStatus === '具体分数' ? undefined : record?.listeningStatus,
                        listeningOpts
                      );
                      return (
                        <TableRow
                          key={studentName}
                          className={`hover:bg-[rgb(var(--brand-rgb)/0.04)] transition-colors ${selectedStudents.has(studentName) ? 'bg-[rgb(var(--brand-rgb)/0.08)]' : ''} ${noRecord ? 'bg-amber-50/70 hover:bg-amber-100/70' : ''}`}
                        >
                          <TableCell className="text-center">
                            <Checkbox checked={selectedStudents.has(studentName)} onCheckedChange={() => toggleSelect(studentName)} aria-label={`选择 ${studentName}`} className="translate-y-[2px]" />
                          </TableCell>
                          <TableCell className="text-base tnum">
                            {record?.rank ? (
                              settings.showRankHeatmap && settings.heatmapMode === 'score' ? (
                                <Badge variant="secondary" className={`heat-badge heat-${heatClass(fullScore > 0 ? (totalScore / fullScore) * 100 : 0)} rounded-md text-[13px] py-0.5 px-2 font-bold`}>{record.rank}</Badge>
                              ) : (
                                <Badge variant={record.rank <= 3 ? "default" : "secondary"} className={record.rank === 1 ? "badge-rank-1 rounded-md text-[13px] py-0.5 px-2.5" : record.rank === 2 ? "badge-rank-2 rounded-md text-[13px] py-0.5 px-2.5" : record.rank === 3 ? "badge-rank-3 rounded-md text-[13px] py-0.5 px-2.5" : "bg-slate-100/80 text-slate-500 rounded-md text-[13px] py-0.5 px-2 font-medium"}>{record.rank}</Badge>
                              )
                            ) : <span className="text-slate-300 text-base">-</span>}
                          </TableCell>
                          <TableCell className="text-base tnum">
                            <button
                              type="button"
                              onClick={() => onViewStudentAnalysis(studentName)}
                              aria-label={`查看 ${getNickname(studentName)} 的学情分析`}
                              className="font-medium hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--brand-rgb)/0.5)]"
                              style={{ color: 'var(--link)' }}
                            >
                              {getNickname(studentName)}
                            </button>
                            <span className="row-quick">
                              <button
                                type="button"
                                title="复制该生本课反馈"
                                aria-label={`复制 ${getNickname(studentName)} 的反馈`}
                                onClick={(e) => { e.stopPropagation(); onCopyStudentFeedback?.(studentName); }}
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                            </span>
                          </TableCell>
                          {col('seasons') && (
                          <TableCell className="text-base tnum">
                            <div className="flex gap-1 items-center justify-center flex-nowrap min-w-[96px]">
                              {(() => {
                                const selectedSet = new Set(record?.seasons || []);
                                const expanded = expandedSeasons.has(studentName);
                                const shown = settings.showAllSeasons || expanded
                                  ? seasons
                                  : seasons.filter(s => selectedSet.has(s.value));
                                return (
                                  <>
                                    {shown.map(({ value, label, className }) => {
                                      const isActive = selectedSet.has(value);
                                      return <button key={value} onClick={() => handleSeasonToggle(studentName, value)} className={`season-tag ${className} ${isActive ? 'active' : 'inactive'}`} title={value}>{label}</button>;
                                    })}
                                    {shown.length === 0 && <span className="text-slate-300 text-sm">无</span>}
                                    {!settings.showAllSeasons && (
                                      <button
                                        onClick={() => setExpandedSeasons(prev => { const n = new Set(prev); if (n.has(studentName)) { n.delete(studentName); } else { n.add(studentName); } return n; })}
                                        className="inline-flex items-center justify-center w-5 h-5 rounded-md border border-dashed border-[rgb(var(--brand-rgb)/0.4)] text-[color:var(--brand)] hover:bg-[rgb(var(--brand-rgb)/0.08)]"
                                        title={expanded ? '收起' : '添加季度'}
                                      >
                                        {expanded ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                                      </button>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          </TableCell>
                          )}
                          {col('attendance') && (
                          <TableCell className="text-base tnum">
                            <div className="space-y-1">
                              <Select value={attendanceShown} onValueChange={(value) => handleAttendanceChange(studentName, unwrapClear(value))}>
                                <SelectTrigger aria-label={`${studentName} 考勤`} className={`w-24 h-9 text-sm rounded-lg ${optionToneClass(record?.attendance)} ${/迟到|缺勤|缺席/.test(record?.attendance || '') ? 'opt-negative' : ''}`} style={optStyleOf('attendance', record?.attendance)}><SelectValue placeholder="—" /></SelectTrigger>
                                <SelectContent>
                                  {CLEAR_ITEM}
                                  {attendanceDisplay.raw && !transferred && <SelectItem value={attendanceDisplay.raw}>{attendanceDisplay.raw}</SelectItem>}
                                  {attendanceOpts.map(opt => <SelectItem key={opt} value={opt}>{opt}</SelectItem>)}
                                </SelectContent>
                              </Select>
                              {transferred && <NoteInput placeholder="调课原因" value={record?.adjustReason || ''} onCommit={(v) => handleAdjustReasonChange(studentName, v)} className="w-24 h-7 text-sm rounded-lg" />}
                            </div>
                          </TableCell>
                          )}
                          {col('classPerformance') && (
                          <TableCell className="text-base tnum">
                            <Select value={classPerfDisplay.value} onValueChange={(value) => handleClassPerformanceChange(studentName, unwrapClear(value))}>
                              <SelectTrigger className={`w-24 h-9 text-sm rounded-lg truncate ${optionToneClass(record?.classPerformance)} ${isNegOpt(record?.classPerformance) ? 'opt-negative' : ''}`} style={optStyleOf('classPerformance', record?.classPerformance)}><SelectValue placeholder="—" /></SelectTrigger>
                              <SelectContent>
                                {CLEAR_ITEM}
                                {classPerfDisplay.raw && <SelectItem value={classPerfDisplay.raw}>{classPerfDisplay.raw}</SelectItem>}
                                {classPerfOpts.map(opt => <SelectItem key={opt} value={opt}>{opt}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          )}
                          {col('homework') && (
                          <TableCell className="text-base tnum">
                            <Select value={homeworkDisplay.value} onValueChange={(value) => handleHomeworkChange(studentName, unwrapClear(value))}>
                              <SelectTrigger className={`w-24 h-9 text-sm rounded-lg truncate ${optionToneClass(record?.homeworkStatus)} ${isNegOpt(record?.homeworkStatus) ? 'opt-negative' : ''}`} style={optStyleOf('homework', record?.homeworkStatus)}><SelectValue placeholder="—" /></SelectTrigger>
                              <SelectContent>
                                {CLEAR_ITEM}
                                {homeworkDisplay.raw && <SelectItem value={homeworkDisplay.raw}>{homeworkDisplay.raw}</SelectItem>}
                                {homeworkOpts.map(opt => <SelectItem key={opt} value={opt}>{opt}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          )}
                          {col('listening') && (
                          <TableCell className="text-base tnum">
                            <div className="flex items-center gap-1">
                              <Select value={listeningDisplay.value} onValueChange={(value) => handleListeningChange(studentName, unwrapClear(value))}>
                                <SelectTrigger className={`w-24 h-9 text-sm rounded-lg truncate ${optionToneClass(record?.listeningStatus === '具体分数' ? '完成' : record?.listeningStatus)} ${isNegOpt(record?.listeningStatus) ? 'opt-negative' : ''}`} style={optStyleOf('listening', record?.listeningStatus)}><SelectValue placeholder="—" /></SelectTrigger>
                                <SelectContent>
                                  {CLEAR_ITEM}
                                  {listeningDisplay.raw && <SelectItem value={listeningDisplay.raw}>{listeningDisplay.raw}</SelectItem>}
                                  {listeningOpts
                                    .filter(o => !['未完成', '未加入', '具体分数'].includes(o))
                                    .map(opt => <SelectItem key={opt} value={opt}>{opt}</SelectItem>)}
                                  <SelectItem value="未完成">未完成</SelectItem>
                                  <SelectItem value="未加入">未加入</SelectItem>
                                  <SelectItem value="具体分数">具体分数</SelectItem>
                                </SelectContent>
                              </Select>
                              {record?.listeningStatus === '具体分数' && <ScoreInput value={(record?.listeningScore ?? 0)} max={100} placeholder="0" onCommit={(n) => handleListeningScoreChange(studentName, n)} className="w-16 h-9 text-sm rounded-lg" />}
                            </div>
                          </TableCell>
                          )}
                          {col('scores') && visibleQuestionTypes.map(qt => {
                            // 附加项（如口语得分）并非每次课都登记：未登记时使用「—」占位，
                            // 不与"真实 0 分"混淆
                            const quizOptional = !!qt.excludeFromTotal;
                            // 附加项（口语）只在请假/缺勤时隐藏；调课与无记录时仍可登记。
                            // 调课要区分「调入/调出」：调入（有小测数据）分数正常显示并可编辑，
                            // 只有调出才隐藏——与上面 quizDash 的口径必须一致（2026-10-17 修正）。
                            const blockInput = enrolledAbsent || (transferred && !transferIn && !quizOptional);
                            const hideCell = blockInput || noRecord;
                            const rawScore = hideCell ? undefined : record?.scores?.[qt.id];
                            const isOptional = !!qt.excludeFromTotal;
                            const score = typeof rawScore === 'number' ? rawScore : 0;
                            const notRegistered = isOptional && typeof rawScore !== 'number';
                            const avgScore = stats.avgScores[qt.id] || 0;
                            const isWeak = isQtWeak(qt, score, avgScore);
                            const isStrong = isQtStrong(qt, score, avgScore);
                            // 数据条宽度：按占满分比例，或按与班均相对差映射到 0-100%（封顶，不随高分继续拉长）
                            const barPct = settings.dataBarMode === 'ratio'
                              ? Math.min(92, qt.fullScore > 0 ? (score / qt.fullScore) * 92 : 0)
                              : Math.max(4, Math.min(92, avgScore > 0 ? 50 + ((score - avgScore) / avgScore) * 46 : 0));
                            const inputCls = settings.showDataBars
                              ? 'score-input'
                              : `w-16 h-9 text-center text-lg font-semibold rounded-lg ${isWeak ? 'border-rose-300 bg-rose-50 text-rose-700' : ''} ${isStrong ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : ''}`;
                            // 口语等附加项：分数下方自动给出档位徽标（只读，永远与分数一致）。
                            // 未登记 / 请假缺勤时 oralRatings 里没有该项 → 不渲染徽标，
                            // 输入框仍显示「—」占位，绝不出现「再加油💪」这类误导评价。
                            const rating = isOptional && record ? oralRatings.get(oralKey(record.id, qt.id)) : undefined;
                            return (
                              <TableCell key={qt.id} className="text-base tnum">
                                <div className="flex flex-col items-center gap-1">
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span className={`score-cell w-14 h-9 rounded-lg ${settings.showDataBars ? 'border border-black/10' : ''}`}>
                                        {settings.showDataBars && score > 0 && !notRegistered && (
                                          <span
                                            className={`score-bar ${isWeak ? 'weak' : isStrong ? 'strong' : ''}`}
                                            style={{ transform: `scaleX(${barPct / 100})` }}
                                          />
                                        )}
                                        <ScoreInput disabled={blockInput} value={rawScore} max={qt.fullScore} label={`${studentName} ${qt.name}`} placeholder="—" onCommit={(n) => handleScoreChange(studentName, qt.id, n)} className={`${inputCls} w-16 h-9 text-center text-lg font-semibold rounded-lg`} />
                                      </span>
                                    </TooltipTrigger>
                                    <TooltipContent><p>班均: {avgScore.toFixed(1)}</p><p>差距: {(score - avgScore) >= 0 ? '+' : ''}{(score - avgScore).toFixed(1)}</p></TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                                {rating && (
                                  <span
                                    className={`inline-flex items-center justify-center max-w-full px-1.5 py-0.5 rounded-md border text-[11px] leading-none font-semibold whitespace-nowrap ${oralToneClass(rating, oralRating)}`}
                                    title={explainRating(rating, oralRating)}
                                  >
                                    {rating.label}
                                  </span>
                                )}
                                </div>
                              </TableCell>
                            );
                          })}
                          {visibleCustomFields.map(cf => (
                            <TableCell key={cf.id} className="text-center text-base">
                              {cf.kind === 'number' ? (
                                <ScoreInput
                                  value={Number(record?.customValues?.[cf.id] ?? 0)}
                                  max={cf.fullScore}
                                  placeholder="—"
                                  onCommit={(n) => handleCustomChange(studentName, cf.id, n)}
                                  className="w-16 h-9 text-center text-sm rounded-lg mx-auto"
                                />
                              ) : (
                                <Select
                                  value={String(record?.customValues?.[cf.id] ?? '')}
                                  onValueChange={(v) => handleCustomChange(studentName, cf.id, unwrapClear(v))}
                                >
                                  {/* 2026-10-16：自定义字段套用与内置列相同的语义底色（导入的新字段不再是一片白） */}
                                  <SelectTrigger className={`w-24 h-9 text-sm rounded-lg truncate ${optionToneClass(String(record?.customValues?.[cf.id] ?? ''))}`} style={optStyleOf(`cf:${cf.id}`, String(record?.customValues?.[cf.id] ?? ''))}><SelectValue placeholder="—" /></SelectTrigger>
                                  <SelectContent>
                                    {CLEAR_ITEM}
                                    {(cf.options || []).map(op => <SelectItem key={op} value={op}>{op}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                              )}
                            </TableCell>
                          ))}
                          <TableCell className="text-center text-base">
                            <span className="total-bar-wrap tnum">
                              <span className="relative z-[1] font-bold text-xl" style={{ color: quizDash ? '#cbd5e1' : 'var(--brand)' }}>{quizDash ? '-' : totalScore}</span>
                            </span>
                            {fullScore > 0 && !quizDash && <span className="text-sm text-slate-400">/{fullScore}</span>}
                          </TableCell>
                          {col('correctRate') && (
                          <TableCell className="text-center text-base">
                            {quizDash ? <span className="text-slate-300 text-base">-</span> : (
                              <Badge variant="secondary" className={`heat-badge rounded-full text-sm py-1 px-3 font-semibold ${settings.showRankHeatmap ? `heat-${heatClass(correctRate)}` : 'bg-slate-100 text-slate-600'}`}>{correctRate}%</Badge>
                            )}
                          </TableCell>
                          )}
                          {col('correctRate') && (
                          <TableCell className="text-center text-base">
                            {quizDash ? (
                              <span className="text-slate-300 text-base">-</span>
                            ) : record ? (
                              correctRate >= (lessonConfig.passThreshold ?? 80)
                                ? <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 rounded-full text-sm py-0.5 px-2 font-semibold">✓ 过关</Badge>
                                : <Badge className="bg-rose-100 text-rose-700 border-rose-200 rounded-full text-sm py-0.5 px-2 font-semibold">✗ 未过关</Badge>
                            ) : <span className="text-slate-300">-</span>}
                          </TableCell>
                          )}
                          {col('weakPoints') && (
                          <TableCell className="text-base tnum">
                            {quizDash ? (
                              <span className="text-slate-300 text-base">-</span>
                            ) : weakPoints.length > 0 ? (
                              <div className="flex flex-nowrap items-center gap-1 overflow-hidden">
                                {weakPoints.slice(0, 2).map((wp, i) => (
                                  <TooltipProvider key={i}>
                                    <Tooltip>
                                      <TooltipTrigger><Badge variant="destructive" className="text-sm gap-1 bg-gradient-to-r from-rose-400 to-red-500 py-1 px-2"><AlertTriangle className="w-4 h-4" />{wp.category}</Badge></TooltipTrigger>
                                      <TooltipContent><p>板块：{wp.questionTypeNames.join('、')}</p><p>得分率 {Math.round(wp.studentRate * 100)}%，低于班均 {Math.round(Math.abs(wp.diffRate) * 100)} 个百分点</p></TooltipContent>
                                    </Tooltip>
                                  </TooltipProvider>
                                ))}
                                {weakPoints.length > 2 && <span className="text-xs text-slate-400 shrink-0">+{weakPoints.length - 2}</span>}
                              </div>
                            ) : record ? <span className="text-emerald-600 text-base flex items-center gap-1">无明显薄弱项</span> : <span className="text-slate-300 text-base">-</span>}
                          </TableCell>
                          )}
                          {col('note') && (
                          <TableCell className="text-base tnum">
                            <Input
                              type="text"
                              placeholder="输入备注"
                              value={record?.note || ''}
                              onChange={(e) => setFieldFor(studentName, { note: e.target.value })}
                              className="w-24 h-9 text-sm rounded-lg"
                            />
                          </TableCell>
                          )}
                          {col('actions') && (
                          <TableCell className="text-base tnum">
                            <div className="flex justify-center gap-1">
                              {onClearRecord && (
                                <Button variant="ghost" size="sm" onClick={() => record && onClearRecord(record.id)} disabled={!record} className="h-8 w-8 p-0 text-slate-400 hover:text-amber-600 hover:bg-amber-50" aria-label="清空记录内容" title="清空记录内容（保留考勤/学习轨迹，可撤销）"><Eraser className="w-4 h-4" /></Button>
                              )}
                              <Button variant="ghost" size="sm" onClick={() => handleDeleteRecord(studentName)} className="h-8 w-8 p-0 text-slate-400 hover:text-rose-600 hover:bg-rose-50" aria-label="删除记录" title="删除记录"><Trash2 className="w-4 h-4" /></Button>
                              {lessonRoster.eligibleForLeaving.includes(studentName) && <Button variant="ghost" size="sm" onClick={() => onRemoveStudent(studentName)} className="h-8 w-8 p-0 text-slate-400 hover:text-slate-700 hover:bg-slate-100" aria-label="移除学生" title="移除学生"><UserMinus className="w-4 h-4" /></Button>}
                            </div>
                          </TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                    {/* 底部统计行：.class-stats-row 让每个 td 吸底（sticky 作用于单元格才可靠），纵向滚动始终可见 */}
                    <TableRow className="class-stats-row font-semibold">
                      <TableCell className="bg-white"></TableCell>
                      <TableCell className="text-sm font-bold text-slate-700 bg-white" colSpan={2}>
                        <div className="flex items-center gap-2">
                          <BarChart3 className="w-4 h-4" style={{ color: 'var(--brand)' }} />
                          <span>班级统计</span>
                        </div>
                      </TableCell>
                      {col('seasons') && <TableCell className="bg-white"></TableCell>}
                      {col('attendance') && <TableCell className="bg-white"></TableCell>}
                      {col('classPerformance') && <TableCell className="bg-white"></TableCell>}
                      {col('homework') && <TableCell className="bg-white"></TableCell>}
                      {col('listening') && <TableCell className="bg-white"></TableCell>}
                      {col('scores') && visibleQuestionTypes.map(qt => {
                        // 附加项（口语等）只对已登记的值求平均；无人登记时显示「—」
                        const avg = stats.avgScores[qt.id];
                        const hasAvg = typeof avg === 'number' && avg > 0;
                        return (
                          <TableCell key={qt.id} className="text-center text-sm">
                            <span className={`inline-flex items-center justify-center min-w-[46px] px-2 py-1 rounded-md font-bold bg-white/70 border ${qt.excludeFromTotal ? 'text-[color:var(--ink-3)] border-slate-200' : 'text-[color:var(--brand)] border-[rgb(var(--brand-rgb)/0.2)]'}`}>
                              {hasAvg ? avg.toFixed(1) : '—'}
                            </span>
                          </TableCell>
                        );
                      })}
                      {/* 自定义列占位：与表头(717)/行体(928)列序对齐，缺失会导致统计行错位 */}
                      {visibleCustomFields.map(cf => <TableCell key={cf.id} className="bg-white"></TableCell>)}
                      <TableCell className="text-center text-sm">
                        <span className="inline-flex items-center justify-center px-2 py-1 rounded-md font-bold text-emerald-700 bg-emerald-50/80 border border-emerald-200">
                          {stats.avgScore.toFixed(1)}
                        </span>
                      </TableCell>
                      {col('correctRate') && (
                        <TableCell className="text-center text-sm">
                          <span className={`inline-flex items-center justify-center px-2 py-1 rounded-md font-bold ${classRate >= (lessonConfig.passThreshold ?? 80) ? 'text-emerald-700 bg-emerald-50/80 border border-emerald-200' : 'text-rose-700 bg-rose-50/80 border border-rose-200'}`}>
                            {classRate.toFixed(1)}%
                          </span>
                        </TableCell>
                      )}
                      {col('correctRate') && <TableCell className="bg-white"></TableCell>}
                      {col('weakPoints') && <TableCell className="bg-white"></TableCell>}
                      {col('note') && <TableCell className="bg-white"></TableCell>}
                      {col('actions') && <TableCell className="bg-white"></TableCell>}
                    </TableRow>
                  </TableBody>
                </table>
              </div>
            </div>
            {/* 底部操作条：常规文档流（不再固定），随页面正常滚动 */}
            <div className="flex gap-2 flex-wrap mt-4">
              <Button onClick={() => setShowAddDialog(true)} variant="outline" className="gap-2 rounded-[var(--r-md)] border-[rgb(var(--brand-rgb)/0.25)] text-[color:var(--brand)] hover:bg-[rgb(var(--brand-rgb)/0.06)]"><UserPlus className="w-4 h-4" />添加学员</Button>
              <Button onClick={onExportData} variant="outline" className="gap-2 rounded-[var(--r-md)] border-[rgb(var(--brand-rgb)/0.25)] text-[color:var(--brand)] hover:bg-[rgb(var(--brand-rgb)/0.06)]"><Download className="w-4 h-4" />导出CSV</Button>
            </div>
          </>
        )}
      </CardContent>
      <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
        <DialogContent className="liquid-glass-card">
          <DialogHeader><DialogTitle>添加学员</DialogTitle><DialogDescription>正式学员会加入本班名单。临时调入只登记本课。</DialogDescription></DialogHeader>
          <div className="space-y-4 mt-4">
            <Input placeholder="输入学生姓名" value={newStudentName} onChange={(e) => setNewStudentName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleAddStudent()} className="liquid-glass-input" />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={!newStudentName.trim() || students.includes(newStudentName.trim())}
                onClick={() => handleAddStudent(true)}>登记临时调入</Button>
              <Button disabled={!newStudentName.trim()} onClick={() => handleAddStudent()} className="liquid-glass-button">加入本班名单</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

    </Card>
  );
}
