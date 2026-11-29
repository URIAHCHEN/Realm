// 考勤类型
export type AttendanceType = string;

// 作业状态类型
export type HomeworkStatusType = string;

// 课后任务状态类型
export type ListeningStatusType = string;

// 季节类型
export type SeasonType = '暑' | '秋' | '寒' | '春';

// 题型
export interface QuestionType {
  id: string;
  name: string;
  fullScore: number;
  order: number;
  /** 所属板块（用于按板块判断薄弱项）；留空则按题型名称自动归类 */
  category?: string;
  /**
   * 不计入小测总分与正确率（如「口语得分」属于作业成绩，且并非每次课都登记）。
   * 标记后：不计入总分分子/分母、不参与正确率与薄弱项统计；
   * 表格中按「可空」处理——未登记显示为空而不是 0，班级平均只统计已登记值。
   */
  excludeFromTotal?: boolean;
}

// 自定义列：选项型（下拉）或分数型（数值，可含满分）
export interface CustomField {
  id: string;
  name: string;
  kind: 'select' | 'number';
  /** kind==='select' 时的可选项 */
  options?: string[];
  /** kind==='number' 时的满分（可选，用于比例/数据条） */
  fullScore?: number;
  /** 仅分数型：是否计入总分与正确率分母 */
  includeInTotal?: boolean;
  order: number;
}

// 固定列的自定义标题（可留空使用默认名）
export interface ColumnLabels {
  seasons?: string;
  attendance?: string;
  classPerformance?: string;
  homework?: string;
  listening?: string;
  note?: string;
  pass?: string;
}

// 班群公示表彰模板
export interface PraiseTemplate {
  id: string;
  name: string;
  template: string;
}

// 课次配置
export interface LessonConfig {
  questionTypes: QuestionType[];
  attendanceOptions: string[];
  homeworkOptions: string[];
  listeningOptions: string[];
  /** 课堂表现选项（固定列，层级与考勤相同；未配置时用默认选项） */
  classPerformanceOptions?: string[];
  /** 选项颜色标记：groupKey(attendance|homework|listening|classPerformance|cf:<fieldId>) -> 选项 -> 颜色(#rrggbb) */
  optionColors?: { [groupKey: string]: { [option: string]: string } };
  feedbackTemplate: string;
  privateFeedbackMode?: 'adaptive' | 'template';
  /** 「四个一」反馈模板；留空则使用内置默认结构（含【开场】【优秀表现】【待提升】【下一步】【素材】等占位符） */
  fourInOneTemplate?: string;
  praiseTemplate: string;
  /** 多套表彰模板（优先于 praiseTemplate 使用；为空时回退 praiseTemplate） */
  praiseTemplates?: PraiseTemplate[];
  homeworkText: string;
  /** 自定义列定义（选项型/分数型），按课次配置 */
  customFields?: CustomField[];
  /** 固定列自定义标题，如将"课后任务"改为其他名称 */
  columnLabels?: ColumnLabels;
  /** 本课次隐藏的列（列 id 见 lib/displaySettings 的 COLUMN_LABELS；全局显示设置之上再收一层） */
  hiddenColumns?: string[];
  /** 班群公示：按表彰类型各存一份模板（缺省回落 praiseTemplate） */
  praiseTemplateByType?: { entrance?: string; listening?: string; comprehensive?: string };
  /** 班群公示参数：风云榜名次 / 达人名额 / 综合表彰包含哪些板块 */
  praiseParams?: {
    entranceTopN?: number;
    listeningTopN?: number;
    sections?: { entrance?: boolean; listening?: boolean; homework?: boolean; allPresent?: boolean; progress?: boolean };
  };
  /** 过关正确率阈值（百分比），达到或超过判定为过关；默认 80 */
  passThreshold?: number;
}

// 学生记录
export interface StudentRecord {
  id: string;
  studentName: string;
  lessonNumber: number;
  seasons: SeasonType[];
  attendance: string;
  /** 课堂表现（选项型固定列，可清空） */
  classPerformance?: string;
  adjustReason?: string;
  homeworkStatus: string;
  listeningStatus: string;
  listeningScore: number;
  scores: { [questionTypeId: string]: number };
  /** 自定义列的值：选项字符串 或 分数数字，按 CustomField.id 存储 */
  customValues?: { [fieldId: string]: string | number };
  totalScore: number;
  correctRate: number;
  rank: number;
  date: string;
  /** 备注 */
  note?: string;
}

// 全局学生（跨班型同步）
export interface GlobalStudent {
  name: string;
  nicknames: { [classId: string]: string };
}

// 班级
export interface Class {
  id: string;
  name: string;
  /** 财年季度，如 FY27Q1 / FY27Q2 */
  term?: string;
  /** 班级批次编号，如 TG3ZY078 */
  batchCode?: string;
  students: string[];
  records: StudentRecord[];
  lessonConfigs: { [lessonNumber: string]: LessonConfig };
  /**
   * 学员加入课次（可选）：{ 学员名: 课次号 }。
   * 用于「中途插班」的判断——早于加入课次的课次里不应出现该学员，
   * 也不应为他补建记录（否则会以 0 分污染早前课次的统计）。
   */
  studentJoinLesson?: { [studentName: string]: number };
  /**
   * 学员离班课次（可选）：{ 学员名: 课次号 }。
   * 从该课次起学员不再属于本班；历史记录保留，但不得再进入该课次及之后的表扬榜/全勤统计。
   */
  studentLeaveLesson?: { [studentName: string]: number };
  /** 已核实名单归属，供旧数据中只有调课记录的学员辨认正式入班。 */
  studentConfirmedEnrollment?: Record<string, true>;
}

// 预存反馈素材（全局按课次组织；素材以链接形式存储）
export interface SavedFeedback {
  id: string;
  /** 课次序号，用于按第几次课排列 */
  lessonNumber: number;
  /** 标题/场景说明 */
  title: string;
  /** 正文文本 */
  content: string;
  /** 素材链接（图片/视频等，仅存链接） */
  links: string[];
  updatedAt: string;
}

// 口语（附加项）档位判定配置：判定实现在 lib/oralRating.ts，类型放这里避免循环依赖
export interface OralBand {
  /** 得分率百分比下限，达到即入档；最低档填 0 */
  min: number;
  /** 简洁带 emoji 的档位文案，如「很棒哦👍」 */
  label: string;
}

export interface OralRatingConfig {
  /** 总开关：关闭后各处一律不显示判定 */
  enabled: boolean;
  /** 档位表，按 min 降序；加载时会自动排序并剔除非法项 */
  bands: OralBand[];
  /** 相对班均偏移多少「个百分点」触发升/降一档 */
  relativeShiftPct: number;
  /** 启用相对微调所需的最少已登记人数（样本太少时班均无意义，只用固定线） */
  minRegisteredForRelative: number;
}

// 应用配置
export interface AppConfig {
  defaultAttendanceOptions: string[];
  defaultHomeworkOptions: string[];
  defaultListeningOptions: string[];
  /** 课堂表现默认选项（用于新课次） */
  defaultClassPerformanceOptions?: string[];
  /** 全局默认选项版本号；低于当前版本时加载时自动迁移到最新默认选项集 */
  defaultOptionsVersion?: number;
  defaultFeedbackTemplate: string;
  defaultPraiseTemplate: string;
  defaultQuestionTypes: QuestionType[];
  /** 口语等附加项的档位自动判定配置（缺省时用 DEFAULT_ORAL_RATING） */
  oralRating?: OralRatingConfig;
  /** 预存反馈素材库（全局按课次） */
  savedFeedbacks?: SavedFeedback[];
  /** 题型大类归类的人工覆盖（题型名 → 大类 key）；规则命不中的题型由登记人手动选择 */
  qtCategoryOverrides?: Record<string, string>;
}

export interface SchoolScoreSurvey {
  batchCode?: string;
  group?: string;
  reportedRate?: string;
  rankSource?: string;
  classSelection?: string;
  keyClass?: string;
  progress?: string;
  weakness?: string;
  targetScore?: string;
  targetRank?: string;
}

// 校内成绩
export interface SchoolScore {
  id: string;
  /** 所属名册；旧成绩没有此字段，沿用原来的姓名索引。 */
  classId?: string;
  studentName: string;
  studentCode?: string;
  examName: string;
  date: string;
  campus?: string;
  grade?: string;
  subject?: string;
  classType?: string;
  teacherName?: string;
  teacherEmail?: string;
  fiscalYear?: string;
  quarter?: string;
  score: number;
  totalScore: number;
  convertedScore?: number;
  isRecorded: boolean;
  isImproved: boolean;
  improvementType?: string;
  auditResult?: string;
  classRank?: number;
  gradeRank?: number;
  gradeSize?: number;
  classSize?: number;
  gradeLevel?: string;
  enrollmentPercent?: number;
  school?: string;
  note?: string;
  survey?: SchoolScoreSurvey;
}

// 班级统计数据
export interface ClassStats {
  maxScore: number;
  minScore: number;
  avgScore: number;
  avgScores: { [questionTypeId: string]: number };
  /**
   * 各题型「已登记人数」（出勤学员中 scores 里存在该键的人数）。
   * 附加项（口语等）并非每课都登记，班均只算已登记值——消费方需要样本量才能
   * 判断班均是否可信（如口语档位的相对微调要求 ≥3 人，见 lib/oralRating）。
   */
  registeredCounts?: { [questionTypeId: string]: number };
}

// 学生薄弱项
export interface WeakPoint {
  questionTypeId: string;
  questionTypeName: string;
  studentScore: number;
  classAvgScore: number;
  diff: number;
}
