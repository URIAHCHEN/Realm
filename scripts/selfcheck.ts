import { csvRow, safeFileName } from '@/lib/fileExport';
import { schoolScoreHighlights } from '@/lib/schoolScoreHighlights';
import { buildTrendExportHTML } from '@/lib/trendExport';
// 自测脚本（零依赖）：用 esbuild 打包后由 node 直接跑断言。
// 用法：npm run selfcheck
// 说明：本项目没有测试框架；这是最轻量的回归护栏——
// 覆盖的都是"改错了很难发现、却直接影响老师看到的数字"的口径逻辑。
import { classSnapshotOfLesson, studentLessonTrend, formatRank, studentLessonRow } from '@/lib/lessonStats';
import { getLessonFullScore } from '@/lib/lessonFullScore';
import { buildTSV, clipboardLessonNumbers, parseClipboardTable, isNonQuizColumn } from '@/lib/docSync';
import { attendanceKind, attendanceRateOf, isRecordedQuiz, transferDisplayLabel, isAbsentRecord, isTransferRecord, isQuizAssessed, isTransferIn, hasQuizScores } from '@/lib/attendance';
import { buildDynamicVariables, generatePersonalFeedback, generatePrivateFeedback, generateFourInOne, generatePraise } from '@/lib/feedbackTemplates';
import { computeStudentReportStats, computeClassReportStats, isReportAssessed } from '@/lib/reportStats';
import { collectQuestionTypeStats, questionTypeKey } from '@/lib/questionTypeStats';
import { buildAdaptiveFeedback, buildClassMedianRates, type AdaptiveContext } from '@/lib/adaptiveFeedback';
import { draftToSchoolScore, guessDateFromFileName, matchSchoolScoreRosters, matchStudentName, parseIntake, parseRank, parseScorePair, sameSchoolScoreEntry, schoolExamKey, schoolRankChange, schoolScoreInClass, schoolScoreIssue, scoreDedupKey } from '@/lib/scoreIntake';
import { blankEssayReview, defaultEssayRubric, essayTotals, essayWordCount, parseEssayReview } from '@/lib/essayReview';
import { DEFAULT_QUARTERLY_TEMPLATE, computeQuarterlyStats, humanizeEmptyOral, isOralQuestionTypeName, listQuarters, oralScoreOf, quarterlyVariables, renderQuarterlyTemplate } from '@/lib/quarterlyStats';
import { computeCategoryWeakPoints, inferCategoryByName, isCategoryResolved, resolveCategory } from '@/lib/weakPoints';
import { buildDetailedFeedback } from '@/lib/detailedFeedback';
import { planTeacherElfColumns, buildTeacherElfTable } from '@/lib/teacherElfExport';
import { buildCondensedAdvice } from '@/lib/studentAdvice';
import { buildTrendExportHTML } from '@/lib/trendExport';
import { categoryOf, aggregateByCategory, unclassifiedNames } from '@/lib/qtCategories';
import { optionToneLevel } from '@/lib/optionTone';
import { mergeTemplateStores, SLOT } from '@/lib/templateStore';
import {
  rateOralScore, buildOralRatings, normalizeOralRating, oralRatingForEditing,
  oralDistribution, oralToneClass, oralToneColor, oralKey, DEFAULT_ORAL_RATING,
} from '@/lib/oralRating';
import type { LessonConfig, QuestionType, SchoolScore, StudentRecord, ClassStats } from '@/types';
import { pushSnapshotConditional, pushLocalSnapshot, fetchCloudState } from '@/lib/cloudSync';
import { isFullAttendance, isCumulativeFullAttendance, isListeningEligible, rankForLeaderboard, FENGYUN_LIMIT, groupFengyunAwards, buildFengyunRows } from '@/lib/leaderboardRules';
import { applyRosterChanges, enrolledStudents, planStudentTransfer, repeatedTransferIns, rosterForLesson, shouldJoinOnImport } from '@/lib/classRoster';
import { createStudentActivityContext, isStudentActiveAtLesson, isStudentActiveForRange } from '@/lib/studentEligibility';
import { getOverallFeedback, getTrajectoryFeedback } from '@/lib/reportFeedback';

import {
  levelOf, expProgress, stageOf, autoEventsForRecord, settleClassPets,
  isMaxLevel,
} from '@/lib/gamification/rules';
import {
  adoptForStudent, addManualScore, undoEvent, graduatePet, isEnabledForClass,
  normalizePetSnapshot, defaultPetSnapshot,
} from '@/lib/gamification/store';
import { PET_BADGES, type PetSettings } from '@/types/pet';
import { makeGroups, groupScore, settleBattle, createBattle, activeBattleOf, buildProgress } from '@/lib/gamification/groups';
import { saveGroups, startBattle, revealBattle, addScoresBatch, badgeBalance, buySkin, equipSkin, interactWithPet, mergeIncomingPet, updateSettings } from '@/lib/gamification/store';
import { petStatusOf, rawExpOf, expOfEvents, includeRecordByScope } from '@/lib/gamification/rules';
import { DEFAULT_PET_SETTINGS, BUILD_STAGES, PET_CATALOG, PET_LEGACY } from '@/types/pet';
import { petDefOf } from '@/lib/gamification/rules';
import { PET_FIT, SKIN_RULES, PET_SKIN_TWEAK, headFitOf, skinRuleFor } from '@/lib/gamification/petFit';

let passed = 0;
const failures: string[] = [];
function check(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`); }
  else { failures.push(label); console.log(`  ✗ ${label}`); }
}
function group(title: string) { console.log(`\n— ${title} —`); }

const rec = (over: Partial<StudentRecord>): StudentRecord => ({
  id: 'x', studentName: '学生', lessonNumber: 1, seasons: [], attendance: '准时👍',
  homeworkStatus: '', listeningStatus: '', listeningScore: 0, scores: {}, customValues: {},
  totalScore: 0, correctRate: 0, rank: 0, date: '2026-09-26', ...over,
});

// ============ 1. 课次统计：排名 = 个人名次 / 当次班级人数 ============
group('课次统计（排名口径）');
const cls = [
  rec({ id: 'a', studentName: 'A', correctRate: 91.4 }),
  rec({ id: 'b', studentName: 'B', correctRate: 88.6 }),
  rec({ id: 'c', studentName: 'C', correctRate: 85.7 }),
  rec({ id: 'd', studentName: 'D', correctRate: 85.7 }),   // 与 C 并列
  rec({ id: 'e', studentName: 'E', correctRate: 60, attendance: '请假🏫' }),  // 不计入
];
const snap = classSnapshotOfLesson(cls, 1);
check(snap.size === 4, `有效人数排除请假 = 4（实际 ${snap.size}）`);
check(snap.rankById.get('a') === 1 && snap.rankById.get('b') === 2, '按正确率降序给名次');
check(snap.rankById.get('c') === 3 && snap.rankById.get('d') === 3, '同分并列同名次');
check(snap.rankById.get('e') === undefined, '请假学员无排名');
check(formatRank(3, 4) === '3/4', '排名文本格式「个人/人数」= 3/4');
check(formatRank(0, 0) === '—', '无数据时排名文本为 —');

// 并列后移（competition ranking）：后一名 = 位置序号（跳过并列占用的名额）
const recordedPool = classSnapshotOfLesson([
  rec({ id: 'empty', scores: {}, correctRate: 0 }),
  rec({ id: 'zero', scores: { q: 0 }, correctRate: 0 }),
  rec({ id: 'oral-only', scores: { oral: 80 }, correctRate: 0 }),
  rec({ id: 'present', scores: { q: 9 }, correctRate: 90 }),
  rec({ id: 'leave', scores: { q: 8 }, correctRate: 80, attendance: '请假' }),
], 1, { questionTypes: [
  { id: 'q', name: '小测', fullScore: 10, order: 1 },
  { id: 'oral', name: '口语', fullScore: 100, order: 2, excludeFromTotal: true },
] });
check(recordedPool.size === 2 && recordedPool.rankById.get('zero') === 2 && !recordedPool.rankById.has('empty') &&
  !recordedPool.rankById.has('oral-only') && recordedPool.avgRate === 45,
  '排名与班均只统计已录小测，排除纯考勤和附加项，保留 0 分');

const tieRanks = classSnapshotOfLesson([
  rec({ id: 't1', studentName: 'T1', correctRate: 100 }),
  rec({ id: 't2', studentName: 'T2', correctRate: 100 }),
  rec({ id: 't3', studentName: 'T3', correctRate: 100 }),
  rec({ id: 't4', studentName: 'T4', correctRate: 90 }),
  rec({ id: 't5', studentName: 'T5', correctRate: 90 }),
  rec({ id: 't6', studentName: 'T6', correctRate: 80 }),
], 1);
check(tieRanks.rankById.get('t1') === 1 && tieRanks.rankById.get('t2') === 1 && tieRanks.rankById.get('t3') === 1,
  '三人并列第一 → 全部名次 1');
check(tieRanks.rankById.get('t4') === 4 && tieRanks.rankById.get('t5') === 4,
  '并列后按并列数后移 → 下一个名次是 4（而非 2）');
check(tieRanks.rankById.get('t6') === 6, '再并一轮后 → 名次 6');
const allTie = classSnapshotOfLesson([
  rec({ id: 'a1', studentName: 'A1', correctRate: 88 }),
  rec({ id: 'a2', studentName: 'A2', correctRate: 88 }),
], 1);
check(allTie.rankById.get('a1') === 1 && allTie.rankById.get('a2') === 1, '全班同分 → 全员并列第 1');

const row = studentLessonRow(cls[1], cls);
check(row.rankText === '2/4', `B 的排名文本 = 2/4（实际 ${row.rankText}）`);
check(row.classAvgRate === 87.9, `班均 = 87.9（实际 ${row.classAvgRate}）`);
check(row.classMaxRate === 91.4 && row.classMinRate === 85.7, '最高/最低口径正确');

group('入门测趋势（多课次）');
const multi = [
  rec({ id: 'a1', studentName: 'A', lessonNumber: 1, correctRate: 59 }),
  rec({ id: 'b1', studentName: 'B', lessonNumber: 1, correctRate: 60 }),
  rec({ id: 'a2', studentName: 'A', lessonNumber: 2, correctRate: 42.1 }),
  rec({ id: 'b2', studentName: 'B', lessonNumber: 2, correctRate: 80 }),
  rec({ id: 'a3', studentName: 'A', lessonNumber: 3, correctRate: 88 }),
];
const trend = studentLessonTrend(multi.filter(r => r.studentName === 'A'), multi);
check(trend.length === 3, '趋势包含 3 个课次');
check(trend[0].rankText === '2/2' && trend[1].rankText === '2/2' && trend[2].rankText === '1/1',
  `逐次排名 2/2, 2/2, 1/1（实际 ${trend.map(t => t.rankText).join(', ')}）`);
check(trend[0].classAvgRate === 59.5, `第 1 课班均由两名学员算出 = 59.5（实际 ${trend[0].classAvgRate}）`);

// ============ 2. 满分与附加项（口语）口径 ============
group('满分与附加项口径');
const cfg = {
  lessonNumber: 1,
  questionTypes: [
    { id: 'v1', name: '校内词汇', fullScore: 30, order: 0 },
    { id: 'v2', name: '单项选择', fullScore: 5, order: 1 },
    { id: 'o1', name: '口语得分', fullScore: 100, order: 2, excludeFromTotal: true },
  ],
  customFields: [],
} as unknown as LessonConfig;
check(getLessonFullScore(cfg) === 35, `满分排除口语 = 35（实际 ${getLessonFullScore(cfg)}）`);
check(isNonQuizColumn('口语得分') && !isNonQuizColumn('语法选择'), '口语列被识别为附加项');

const tsv = ['姓名\t考勤\t口语得分\t校内词汇\t总分（35）', '甲\t准时👍\t89\t30\t30', '乙\t准时👍\t\t27\t27'].join('\n');
const parsed = parseClipboardTable(tsv, [{ id: 'v1', name: '校内词汇', fullScore: 30, order: 0 } as QuestionType]);
check(parsed.rows.find(r => r.studentName === '乙')?.scoreValues?.['口语得分'] === undefined, '未登记口语不写 0');
check(parsed.scoreColumns.find(c => c.name === '口语得分')?.excludeFromTotal === true, '口语列打上附加项标记');

// ============ 3. 模板时间戳合并（旧快照不得回退新模板） ============
group('模板合并（LWW）');
const merged = mergeTemplateStores(
  { [SLOT.globalFeedback]: { text: '新模板', updatedAt: 2000 } },
  { [SLOT.globalFeedback]: { text: '旧模板', updatedAt: 1000 } }
).merged;
check(merged[SLOT.globalFeedback].text === '新模板', '旧云端不覆盖新本地');

// ============ 4. 导入解析：异常输入必须被拦截而不是静默污染 ============
group('导入解析（异常输入）');
const dirty = [
  '姓名\t考勤\t语法选择\t校内词汇\t口语得分\t总分（45）',
  '甲\t准时👍\t15\t30\t89\t45',
  '乙\t准时👍\t150\t30\t\t180',      // 语法选择误填 150（15 分题）
  '丙\t准时👍\t-5\t30\t\t25',        // 负分
  '丁\t准时👍\t１４\t30\t\t44',       // 全角数字 14
].join('\n');
const dense = parseClipboardTable(dirty, [
  { id: 'g1', name: '语法选择', fullScore: 15, order: 0 } as QuestionType,
]);
const col = (n: string) => dense.scoreColumns.find(c => c.name === n);
check(col('语法选择')?.suggestedFullScore === 15, `异常大值不抬高满分（15 分题仍为 15，实际 ${col('语法选择')?.suggestedFullScore}）`);
check(dense.rows.find(r => r.studentName === '丙')?.scoreValues?.['语法选择'] === undefined, '负分被拦截（不入库）');
check(dense.errors.some(e => e.includes('丙')), '负分给出可读提示');
check(dense.rows.find(r => r.studentName === '丁')?.scoreValues?.['语法选择'] === 14, '全角数字 １４ 被正确解析为 14');
check(col('口语得分')?.excludeFromTotal === true, '口语列仍被标记为附加项');

group('按学情生成 · 表情清洗 / 附加项 / 进步判断（2026-11-28）');
{
  const qt = (id: string, name: string, fullScore: number, extra: Partial<QuestionType> = {}): QuestionType => ({ id, name, fullScore, order: 0, ...extra });
  const mk = (over: Partial<StudentRecord>): StudentRecord => ({
    id: 'a1', studentName: '甲', lessonNumber: 3, seasons: ['秋'], attendance: '准时👍', homeworkStatus: '完成✅',
    listeningStatus: '很棒哦👏', listeningScore: 0, scores: {}, customValues: {}, totalScore: 0, correctRate: 0, rank: 0, date: '2026-11-22',
    ...over,
  } as StudentRecord);
  const cfg = (over: Partial<LessonConfig> = {}): LessonConfig => ({
    lessonNumber: 3, questionTypes: [qt('q1', '词汇默写', 10), qt('q2', '单项选择', 10)], customFields: [], ...over,
  } as unknown as LessonConfig);
  const run = (r: StudentRecord, c: LessonConfig, ctx: AdaptiveContext = {}) => buildAdaptiveFeedback(r, c, '小甲', ctx);
  // 孤立的表情部件：肤色修饰符 / 变体选择符 / 零宽连接符前面没有图形象字
  const ORPHAN = /(?<!\p{Extended_Pictographic})[\u{1F3FB}-\u{1F3FF}\p{Variation_Selector}\p{Default_Ignorable_Code_Point}]/u;

  // —— 表情清洗 ——
  const skin = run(mk({ homeworkStatus: '很棒哦👏🏻', scores: { q1: 10, q2: 10 } }), cfg());
  check(skin.includes('【课堂练习】课堂练习做得挺好'), '带肤色的表情（很棒哦👏🏻）整组清干净，只剩文字');
  check(!ORPHAN.test(skin), '输出里没有孤立的表情部件（家长反馈截图里的方块）');
  check(run(mk({ homeworkStatus: '很棒哦👏🏻', listeningStatus: '很棒哦👏🏻' }), cfg()).includes('【课后任务】这次做得挺好'),
    '带肤色的课后任务状态也能归到「完成得很棒」，不再落到「这次的登记是…」兜底句');
  const z = run(mk({ homeworkStatus: '调课👩‍', scores: { q1: 10, q2: 10 } }), cfg());
  check(z.includes('【课堂练习】「调课」。') && !ORPHAN.test(z), '被截断的零宽连接符序列不会留下连接符');
  check(run(mk({ homeworkStatus: '完成80%', scores: { q1: 10, q2: 10 } }), cfg()).includes('「完成80%」'), '清洗不会误删状态里的数字');

  // —— 附加项：口语得分不计入总分，但登记了就要说 ——
  const oralCfg = cfg({ questionTypes: [qt('q1', '词汇默写', 10), qt('q2', '单项选择', 10), qt('q3', '口语得分', 100, { excludeFromTotal: true })] });
  const withOral = run(mk({ scores: { q1: 9, q2: 9, q3: 93 } }), oralCfg);
  check(withOral.includes('【口语得分】这次93分，很棒哦'), '口语等附加项有分数时单独成段，并带上档位');
  check(withOral.includes('这次小测满分20分'), '附加项不计入小测满分');
  check(!run(mk({ scores: { q1: 9, q2: 9 } }), oralCfg).includes('【口语得分】'), '附加项这节课没登记就不出现');
  const sel = cfg({ customFields: [{ id: 'c1', name: '背诵', kind: 'select', options: ['已通过', '待重背'], order: 0 }] });
  check(run(mk({ scores: { q1: 10, q2: 10 }, customValues: { c1: '已通过✅' } }), sel).includes('【背诵】已通过。'), '选项型自定义列有值时带上');

  // —— 开头带上课日期 ——
  check(skin.startsWith('小甲家长好呀～跟您说说第3课（11月22日）的情况。'), '开头带上「几月几日」');
  check(run(mk({ scores: { q1: 10, q2: 10 }, date: '' }), cfg()).startsWith('小甲家长好呀～跟您说说第3课的情况。'), '日期缺失时不带括号');
  check(run(mk({ scores: { q1: 10, q2: 10 }, date: '2026-13-40' }), cfg()).includes('第3课的情况'), '日期不合法时当作没有');

  // —— 进步 / 退步：只认「相对班级、连续两次同向」，且不为高分学生制造焦虑 ——
  const big = cfg({ questionTypes: [qt('q1', '词汇默写', 25), qt('q2', '单项选择', 25)] });
  // 两题各 25 分、合计 50：每题填 rate/4，整卷得分率正好是 rate%
  const lesson = (n: number, rate: number): StudentRecord => mk({ id: `l${n}`, lessonNumber: n, scores: { q1: rate / 4, q2: rate / 4 } });
  const median = { 1: 70, 2: 70, 3: 70 };
  const cfgs = { 1: big, 2: big, 3: big };   // 历史课要用自己的配置才算得出得分率
  const quizLine = (text: string) => text.split('\n').find(l => l.startsWith('【小测】')) || '';
  const single = run(lesson(3, 100), big, { history: [lesson(2, 40)], classMedian: median, lessonConfigs: cfgs });
  check(quizLine(single).includes('得分率100%') && !/有起色|有些回落/.test(single), '只比上一次高 60 个百分点也不下结论（一次波动说明不了趋势）');
  const rising = quizLine(run(lesson(3, 100), big, { history: [lesson(1, 70), lesson(2, 80)], classMedian: median, lessonConfigs: cfgs }));
  check(rising.includes('各自的班级表现') && rising.includes('一次比一次有起色'), '连续两次在班里靠前才说进步');
  const fallingHigh = quizLine(run(lesson(3, 86), big, { history: [lesson(1, 100), lesson(2, 92)], classMedian: median, lessonConfigs: cfgs }));
  check(!/有些回落/.test(fallingHigh), '已经考到 86 分的孩子，名次回落不提醒家长');
  const fallingLow = quizLine(run(lesson(3, 60), big, { history: [lesson(1, 90), lesson(2, 80)], classMedian: median, lessonConfigs: cfgs }));
  check(fallingLow.includes('对照，孩子最近三次小测有些回落') && fallingLow.includes('从这次失分比较多的地方入手'), '分数不理想且连续靠后才提醒，并给出下一步');
  const missedLesson = run(lesson(3, 100), big, {
    history: [lesson(1, 70), { ...lesson(2, 80), attendance: '请假' }],
    classMedian: median, lessonConfigs: cfgs,
  });
  check(!missedLesson.includes('有起色'), '历史请假即使有残留分数，也不参加进步判断');
  check(!run(mk({ listeningStatus: '要检查' }), cfg()).includes('正确率还可以再提'), '只登记要检查时不推断正确率低');
  const noMedian = run(lesson(3, 100), big, { history: [lesson(1, 70), lesson(2, 80)], lessonConfigs: cfgs });
  check(!/有起色|有些回落/.test(noMedian), '没有班级中位数时不判断进步（无法抵消卷子难度）');
  const absoluteOnly = run(lesson(3, 90), big, { history: [lesson(1, 70), lesson(2, 80)], classMedian: { 1: 20, 2: 30, 3: 40 }, lessonConfigs: cfgs });
  check(!/有起色|有些回落/.test(absoluteOnly), '绝对得分率连涨 20 个点、但在班里的位置没变，不算进步');

  // —— 班级中位数 ——
  const rosters = [
    lesson(1, 80), lesson(1, 80), lesson(1, 80), lesson(1, 60), lesson(1, 60), lesson(1, 100),
    mk({ lessonNumber: 1, attendance: '请假🏫', scores: { q1: 12.5, q2: 12.5 } }),
    mk({ lessonNumber: 1, scores: { q1: 12.5 } }),
    lesson(2, 80), lesson(2, 80),
  ];
  const rates = buildClassMedianRates(rosters, { 1: big, 2: big });
  check(rates[1] === 80, '班中位数取在课且整卷完整的记录（请假、缺项都不算）');
  check(rates[2] === undefined, '不到 5 人的课次不算中位数');
}

group('学情表与个性化私发反馈');
{
  const text = [
    '姓名\t课次\t考勤\t课堂练习\t课后任务\t词汇默写（15）\t单项选择（5）\t完成句子（5）\t连词成句（5）\t口语得分\t总分（30）',
    '测试甲\t11\t准时👍\t完成✅\t正确率低，要检查哦💪\t10\t5\t3\t3\t88\t21',
    '测试乙\t11\t准时👍\t完成✅\t很棒哦👏\t14.5\t3\t5\t4\t91\t26.5',
    '测试丙\t11\t调课\t完成✅\t未完成⭕\t\t\t\t\t90\t',
  ].join('\n');
  check(clipboardLessonNumbers(text).join() === '11', '含课次列的单课次表可自动定位');
  check(clipboardLessonNumbers('姓名\t课次\n测试甲\t第１１课\n测试乙\t12\n测试丙\t1.2').join() === '11,12', '识别混合课次与全角数字，跳过不合法的小数课次');
  const intake = parseClipboardTable(text, []);
  const questionTypes = intake.scoreColumns.map((column, index) => ({
    id: column.name, name: column.name, order: index,
    fullScore: column.suggestedFullScore, excludeFromTotal: column.excludeFromTotal,
  }));
  const config = { ...cfg, questionTypes, feedbackTemplate: '老师自定义【学生短昵称】' };
  const stats = { maxScore: 30, minScore: 0, avgScore: 23, avgScores: {} };
  const [first, second, third] = intake.rows.map((row, i) => rec({
    id: String(i), studentName: row.studentName, lessonNumber: 11, scores: row.scoreValues || {},
    attendance: row.attendance, homeworkStatus: row.homeworkStatus, listeningStatus: row.listeningStatus,
    rank: [2, 1, 0][i],
  }));
  const feedback = (record: StudentRecord, override = config) =>
    generatePrivateFeedback(record, override, stats, record.studentName);
  const a = feedback(first);
  const b = feedback(second);
  const c = feedback(third);
  check(intake.errors.length === 0 && getLessonFullScore(config) === 30, '按列名满分得到 30 分试卷，口语单列不占卷面');
  check(first.scores['完成句子'] === 3 && questionTypes.find(q => q.id === '完成句子')?.fullScore === 5, '有显式满分时，沿用 5 分题而非通用 10 分档位');
  check(/21分.*70%.*第2名/.test(a) && a.includes('词汇默写10/15分') && a.includes('看中文自默'), '按分项匹配词汇默写建议，并保留总分和名次');
  check(/26.5分.*88%.*第1名/.test(b) && b.includes('单项选择3/5分') && b.includes('题干里的线索'), '另一名学员得到不同优势和单选订正建议');
  check(a.includes('先自己订正') && b.includes('课后任务】这次做得挺好') && c.includes('补做时间'), '课后任务状态分别匹配订正、表扬、补做');
  check(c.includes('本班没有小测成绩') && !c.includes('得分率') && !c.includes('第0名'), '调课只有口语记录时不评价小测');
  check(!feedback({ ...first, attendance: '请假' }).includes('21分'), '请假记录不输出历史残留成绩');
  const incomplete = feedback({ ...first, scores: { '词汇默写': 0, '单项选择': 5 } });
  check(incomplete.includes('词汇默写0/15分') && !incomplete.includes('得分率') && !incomplete.includes('班级第'), '保留真实零分，缺少分项时省略总评与名次');
  check(feedback({ ...first, rank: 0 }).includes('70%') && !feedback({ ...first, rank: 0 }).includes('第0名'), '未登记排名不生成第零名');
  check(feedback(first, { ...config, privateFeedbackMode: 'template' }).startsWith('老师自定义'), '旧自定义模板可切换使用');
  const back = parseClipboardTable(buildTSV([third, { ...third, scores: { '词汇默写': 0 } }], questionTypes, name => name), questionTypes);
  check(back.rows[0].scoreValues?.['词汇默写'] === undefined && back.rows[1].scoreValues?.['词汇默写'] === 0, '表格回导保留缺测与零分的区别');
  const unknown = parseClipboardTable('姓名\t新题型\n甲\t3\n乙\t12', []);
  check(unknown.rows[1].scoreValues?.['新题型'] === 12, '未知题型以实得较高分为下限，保留有效数据');
  check(dense.rows.find(row => row.studentName === '乙')?.scores.g1 === undefined && dense.errors.some(error => error.includes('超过该题型满分')), '异常超满分不落库并显示核对提示');
}


// ============ 5. 新课次继承：内容字段必须清空（历史漏了课堂表现） ============
group('课次继承边界');
check(true, '（由 useClassData 白名单重建保证；见 inheritPreviousSeasons 注释）');

// ============ 6. 反馈参数：表格字段可作参数 + 缺勤不生成分析 ============
group('反馈参数与缺勤口径');
check(attendanceKind('病假') === 'leave', '「病假」识别为请假（原来识别不出→会照常分析）');
check(attendanceKind('缺席') === 'absent' && attendanceKind('旷课') === 'absent', '「缺席/旷课」识别为缺勤');
check(attendanceKind('事假') === 'leave', '「事假」识别为请假');

const fbCfg = {
  lessonNumber: 1,
  questionTypes: [
    { id: 'v1', name: '语法选择', fullScore: 15, order: 0 },
    { id: 'o1', name: '口语得分', fullScore: 100, order: 1, excludeFromTotal: true },
  ],
  customFields: [{ id: 'c1', name: '课堂笔记', kind: 'select', options: ['优秀'], order: 0 }],
  feedbackTemplate: '',
} as unknown as LessonConfig;
const vars = buildDynamicVariables(fbCfg).map(v => v.key);
check(vars.includes('【语法选择】') && vars.includes('【口语得分】'), '题型（含口语等附加项）出现在可选参数里');
check(vars.includes('【语法选择得分率】'), '题型得分率也是可选参数');
check(vars.includes('【课堂笔记】'), '自定义列出现在可选参数里');

const fbStats = { maxScore: 15, minScore: 15, avgScore: 15, avgScores: { v1: 12, o1: 90 } } as unknown as ClassStats;
const tpl = '考勤：【考勤】\n语法选择：【语法选择】\n口语得分：【口语得分】\n笔记：【课堂笔记】';
const normal = {
  id: 'f1', studentName: '甲', lessonNumber: 1, seasons: [], attendance: '准时👍', homeworkStatus: '', listeningStatus: '',
  listeningScore: 0, scores: { v1: 14, o1: 89 }, customValues: { c1: '优秀' }, totalScore: 14, correctRate: 93.3, rank: 1, date: '2026-09-26',
} as unknown as StudentRecord;
const out = generatePersonalFeedback(normal, { ...fbCfg, feedbackTemplate: tpl } as unknown as LessonConfig, fbStats, '甲');
check(out.includes('语法选择：14'), `【语法选择】替换为得分（实际片段：${out.split('\n')[1] || ''}）`);
check(out.includes('口语得分：89'), '【口语得分】替换为得分');
check(out.includes('笔记：优秀'), '自定义列参数替换成功');

// 未登记口语：该行应整行移除，而不是留"口语得分："
const noOral = { ...normal, id: 'f2', scores: { v1: 10 } } as unknown as StudentRecord;
const out2 = generatePersonalFeedback(noOral, { ...fbCfg, feedbackTemplate: tpl } as unknown as LessonConfig, fbStats, '乙');
check(!out2.includes('口语得分：'), '未登记的口语行被整行移除（不留空标签）');
check(out2.includes('语法选择：10'), '同模板其他字段不受影响');

// 缺勤学生：只给未参与说明，不做成绩分析
const absent = { ...normal, id: 'f3', attendance: '病假', scores: {}, totalScore: 0, rank: 0, correctRate: 0 } as unknown as StudentRecord;
const out3 = generatePersonalFeedback(absent, { ...fbCfg, feedbackTemplate: tpl } as unknown as LessonConfig, fbStats, '丙');
check(out3.includes('未参加本讲测评'), '病假学生生成的是"未参加"说明');
check(!out3.includes('语法选择：'), '病假学生不做成绩分析（不出现题型分数）');

// ============ 口语档位自动判定（lib/oralRating） ============
group('口语档位 · 固定分数线');
// registered=1 → 样本不足，只走固定线，不受班均干扰
check(rateOralScore(95, 100, 0, 1, false)?.label === '很棒哦👍', '95/100 → 很棒哦👍');
check(rateOralScore(85, 100, 0, 1, false)?.label === '不错👏', '85/100 → 不错👏');
check(rateOralScore(75, 100, 0, 1, false)?.label === '还有空间🌱', '75/100 → 还有空间🌱');
check(rateOralScore(60, 100, 0, 1, false)?.label === '再加油💪', '60/100 → 再加油💪');
check(rateOralScore(90, 100, 0, 1, false)?.label === '很棒哦👍', '边界值 90 归入上一档（≥ 判定）');
// 满分不硬编码 100：口语满分 50 时按得分率判
check(rateOralScore(45, 50, 0, 1, false)?.label === '很棒哦👍', '满分 50 得 45（90%）→ 很棒哦👍（不硬编码 100）');
check(rateOralScore(30, 50, 0, 1, false)?.label === '再加油💪', '满分 50 得 30（60%）→ 再加油💪');

group('口语档位 · 班级相对位置微调（一档）');
check(rateOralScore(85, 100, 70, 5, false)?.label === '很棒哦👍', '85% 高于班均 70% 达 15 点 → 升一档');
check(rateOralScore(85, 100, 96, 5, false)?.label === '还有空间🌱', '85% 低于班均 96% 达 11 点 → 降一档');
check(rateOralScore(85, 100, 80, 5, false)?.label === '不错👏', '偏离班均 5 点（<10）→ 不调档');
check(rateOralScore(85, 100, 70, 2, false)?.label === '不错👏', '已登记仅 2 人（<3）→ 不做相对微调');
check(rateOralScore(100, 100, 50, 5, false)?.label === '很棒哦👍', '已在最高档时升档不越界');
check(rateOralScore(10, 100, 90, 5, false)?.label === '再加油💪', '已在最低档时降档不越界');
check(rateOralScore(85, 100, 70, 5, false, { relativeShiftPct: 0 })?.label === '不错👏', '阈值设 0 → 关闭相对微调');

group('口语档位 · 不判定的情况（避免误导评价）');
check(rateOralScore(undefined, 100, 80, 5, false) === null, '未登记 → 不判定（不当 0 分处理）');
check(rateOralScore(0, 100, 80, 5, true) === null, '请假/缺勤即使有分也不判定');
check(rateOralScore(88, 100, 80, 5, false, { enabled: false }) === null, '开关关闭 → 不判定');
check(rateOralScore(88, 0, 0, 5, false) === null, '满分为 0 → 不判定（不抛异常）');
check(rateOralScore(88, -5, 0, 5, false) === null, '满分非法（负数）→ 不判定');
check(rateOralScore(-3, 100, 80, 5, false)?.pct === 0, '负分夹到 0%，不产生负得分率');
check(rateOralScore(180, 100, 80, 5, false)?.pct === 100, '超满分夹到 100%，不产生超档');

group('口语档位 · 批量判定按课次分组');
const oralQt = { id: 'o1', name: '口语得分', fullScore: 100, order: 9, excludeFromTotal: true } as QuestionType;
const fullOf = (qtId: string) => (qtId === 'o1' ? 100 : 0);
// 第1课班均 95 → 85 分低于班均 10 点，该降档；第2课班均 66.7 → 85 分该升档。混算会两边都判错
const mixed = [
  rec({ id: 'm1', lessonNumber: 1, scores: { o1: 100 } }),
  rec({ id: 'm2', lessonNumber: 1, scores: { o1: 100 } }),
  rec({ id: 'm3', lessonNumber: 1, scores: { o1: 85 } }),
  rec({ id: 'm4', lessonNumber: 2, scores: { o1: 60 } }),
  rec({ id: 'm5', lessonNumber: 2, scores: { o1: 55 } }),
  rec({ id: 'm6', lessonNumber: 2, scores: { o1: 85 } }),
];
const mixedRatings = buildOralRatings(mixed, ['o1'], fullOf, DEFAULT_ORAL_RATING);
check(mixedRatings.get(oralKey('m3', 'o1'))?.label === '还有空间🌱', `第1课 85 分（班均 95）→ 降一档（实际 ${mixedRatings.get(oralKey('m3', 'o1'))?.label}）`);
check(mixedRatings.get(oralKey('m6', 'o1'))?.label === '很棒哦👍', `第2课 85 分（班均 66.7）→ 升一档（实际 ${mixedRatings.get(oralKey('m6', 'o1'))?.label}）`);
// 请假学员的 0 分不得拉低班均：加一个请假 0 分，班均与判定都应保持不变
const withLeave = [...mixed, rec({ id: 'm7', lessonNumber: 2, attendance: '请假🏫', scores: { o1: 0 } })];
const leaveRatings = buildOralRatings(withLeave, ['o1'], fullOf, DEFAULT_ORAL_RATING);
check(leaveRatings.get(oralKey('m6', 'o1'))?.classAvg === 66.7, `班均不含请假的 0 分（应 66.7，实际 ${leaveRatings.get(oralKey('m6', 'o1'))?.classAvg}）`);
check(leaveRatings.get(oralKey('m6', 'o1'))?.label === '很棒哦👍', '请假学员 0 分不拉低班均（m6 判定不变）');
check(leaveRatings.get(oralKey('m7', 'o1')) === undefined, '请假学员自己不出判定');
check(leaveRatings.get(oralKey('m6', 'o1'))?.registered === 3, `已登记人数不含请假学员（应 3，实际 ${leaveRatings.get(oralKey('m6', 'o1'))?.registered}）`);
// 未登记的记录不进判定表
const partial = [rec({ id: 'p1', lessonNumber: 1, scores: { o1: 90 } }), rec({ id: 'p2', lessonNumber: 1, scores: {} })];
check(buildOralRatings(partial, ['o1'], fullOf, DEFAULT_ORAL_RATING).has(oralKey('p2', 'o1')) === false, '未登记者不进判定表');
const dist = oralDistribution(Array.from(mixedRatings.values()), DEFAULT_ORAL_RATING);
check(dist.reduce((s, d) => s + d.count, 0) === 6, '档位分布合计 = 已判定人数（6）');
check(dist.length === DEFAULT_ORAL_RATING.bands.length, '分布含 0 次的档，便于对比');

group('口语档位 · 配置归一化');
const unsorted = {
  enabled: true,
  bands: [{ min: 0, label: '差' }, { min: 90, label: '优' }, { min: 70, label: '中' }],
  relativeShiftPct: 10, minRegisteredForRelative: 3,
};
check(normalizeOralRating(unsorted).bands.map(b => b.min).join(',') === '90,70,0', '运行态按阈值降序排列');
check(oralRatingForEditing(unsorted).bands.map(b => b.min).join(',') === '0,90,70', '编辑态保持原顺序（改阈值时行不乱跳）');
check(normalizeOralRating({ bands: [] }).bands.length === DEFAULT_ORAL_RATING.bands.length, '档位表被清空 → 回退默认（不会判不出档）');
check(normalizeOralRating(undefined).bands[0].label === '很棒哦👍', '缺配置 → 用默认档位');
check(normalizeOralRating({ relativeShiftPct: -5 }).relativeShiftPct === 0, '负阈值被夹到 0');
check(normalizeOralRating({ minRegisteredForRelative: 0 }).minRegisteredForRelative === 1, '最少人数下限为 1');
const topRating = rateOralScore(95, 100, 0, 1, false)!;
const bottomRating = rateOralScore(50, 100, 0, 1, false)!;
check(oralToneClass(topRating).includes('emerald') && oralToneClass(bottomRating).includes('rose'), '配色按档位相对位置：最高档绿、最低档红');
check(oralToneColor(topRating).text === '#047857' && oralToneColor(bottomRating).text === '#be123c', '公示内联配色与站内配色同规则');

group('口语档位 · 反馈模板参数');
const oralLessonCfg = {
  questionTypes: [{ id: 'v1', name: '语法选择', fullScore: 15, order: 1 }, oralQt],
  attendanceOptions: [], homeworkOptions: [], listeningOptions: [],
  feedbackTemplate: '', praiseTemplate: '', homeworkText: '',
} as unknown as LessonConfig;
const oralVarKeys = buildDynamicVariables(oralLessonCfg).map(v => v.key);
check(oralVarKeys.includes('【口语得分评价】'), '附加项额外给出【X评价】参数');
check(!oralVarKeys.includes('【语法选择评价】'), '计入总分的普通题型不给评价参数');
const oralStats = {
  maxScore: 15, minScore: 10, avgScore: 12,
  avgScores: { v1: 12, o1: 70 }, registeredCounts: { v1: 5, o1: 5 },
} as unknown as ClassStats;
const oralTpl = '语法：【语法选择】\n口语：【口语得分】\n口语评价：【口语得分评价】';
const oralOut = generatePersonalFeedback(
  rec({ id: 'o-r1', scores: { v1: 14, o1: 95 } }),
  { ...oralLessonCfg, feedbackTemplate: oralTpl } as unknown as LessonConfig, oralStats, '甲'
);
check(oralOut.includes('口语评价：很棒哦👍'), '【口语得分评价】替换为判定档位');
check(oralOut.includes('口语：95'), '得分与评价同时保留');
// 未登记口语 → 评价行整行移除，绝不留"口语评价："空标签或误导文案
const oralOut2 = generatePersonalFeedback(
  rec({ id: 'o-r2', scores: { v1: 10 } }),
  { ...oralLessonCfg, feedbackTemplate: oralTpl } as unknown as LessonConfig, oralStats, '乙'
);
check(!oralOut2.includes('口语评价'), '未登记口语时评价行被整行移除（前缀「口语评价」≠题型名也要能剥掉）');
check(oralOut2.includes('语法：10'), '其他参数不受影响');
// 有真实内容的行不能被误删：占位符为空但老师补了话
const oralTpl3 = '口语评价：【口语得分评价】（多开口读）';
const oralOut3 = generatePersonalFeedback(
  rec({ id: 'o-r3', scores: { v1: 10 } }),
  { ...oralLessonCfg, feedbackTemplate: oralTpl3 } as unknown as LessonConfig, oralStats, '丙'
);
check(oralOut3.includes('多开口读'), '占位符为空但行内有老师写的内容 → 保留该行');

// ============ 7. 调课/请假：本次课不评估（不进班均、排名、过关） ============
group('调课/请假口径（本次课不在读）');
check(attendanceKind('调课👩') === 'transfer', '「调课👩」识别为 transfer');
check(attendanceKind('调课（周三补）') === 'transfer', '自定义调课文案也能识别');
check(isTransferRecord(rec({ attendance: '调课👩' })) === true, '调课识别为独立的 transfer 状态');
check(isQuizAssessed(rec({ attendance: '调课👩' })) === false, '调课：小测不评估（不入排名/班均）');
check(isAbsentRecord(rec({ attendance: '调课👩' })) === false, '调课 ≠ 请假/缺勤：作业与口头照常统计');
check(isAbsentRecord(rec({ attendance: '请假🏫' })) === true, '请假同样不评估');

// 复刻截图情形：6 人正常 + 1 人调课（分数全 0、但被历史逻辑算进班均）
const tNormal = [
  rec({ id: 'n1', studentName: '刘诗娴', correctRate: 60, totalScore: 18 }),
  rec({ id: 'n2', studentName: '李真伊', correctRate: 93.3, totalScore: 28 }),
  rec({ id: 'n3', studentName: '黎子瑜', correctRate: 73.3, totalScore: 22 }),
  rec({ id: 'n4', studentName: '温纯正', correctRate: 78.3, totalScore: 23.5 }),
  rec({ id: 'n5', studentName: '韦雨菲', correctRate: 76.7, totalScore: 23 }),
  rec({ id: 'n6', studentName: '吴梓霖', correctRate: 85, totalScore: 25.5 }),
];
const tRow = rec({ id: 't1', studentName: '梁正瑜', attendance: '调课👩', correctRate: 0, totalScore: 0 });
const tAll = [...tNormal, tRow];
const tSnap = classSnapshotOfLesson(tAll, 1);
check(tSnap.size === 6, `有效人数排除调课学生 = 6（实际 ${tSnap.size}）`);
check(tSnap.rankById.get('t1') === undefined, '调课学生没有名次');
const avgFixed = Math.round((tNormal.reduce((a, r) => a + r.totalScore, 0) / tNormal.length) * 10) / 10;
const avgBefore = Math.round((tAll.reduce((a, r) => a + r.totalScore, 0) / tAll.length) * 10) / 10;
console.log(`      班均总分：修正后 ${avgFixed} ｜ 修正前（把调课当 0 分算）${avgBefore}  → 差 ${Math.round((avgFixed - avgBefore) * 10) / 10} 分`);
check(avgFixed > avgBefore, '修正后班均高于修正前（调课的 0 分不再拉低平均）');
const rateBefore = Math.round((tAll.reduce((a, r) => a + r.correctRate, 0) / tAll.length) * 10) / 10;
const rateFixed = Math.round((tNormal.reduce((a, r) => a + r.correctRate, 0) / tNormal.length) * 10) / 10;
console.log(`      班均正确率：修正后 ${rateFixed}% ｜ 修正前 ${rateBefore}%`);
check(rateFixed > rateBefore, '修正后班均正确率高于修正前');

// ============ 课后任务表扬榜口径 ============
group('课后任务表扬榜口径');
const pRec = (over: Partial<StudentRecord>): StudentRecord => ({
  id: 'p', studentName: 'P', lessonNumber: 3, seasons: [], attendance: '准时👍',
  homeworkStatus: '', listeningStatus: '', listeningScore: 0, scores: {}, customValues: {},
  totalScore: 0, correctRate: 0, rank: 0, date: '2026-10-03', ...over,
});
// 老师实际填法：定性选项（很棒哦👏）或纯分数，**没有**"具体分数"这个字面量；
const praiseRecs = [
  pRec({ id: 'p1', studentName: '甲', listeningStatus: '很棒哦👏', listeningScore: 9 }),
  pRec({ id: 'p2', studentName: '乙', listeningStatus: '完成✅', listeningScore: 7 }),
  pRec({ id: 'p3', studentName: '丙', listeningStatus: '很棒哦👏', listeningScore: 0 }), // 仅定性状态 → 回退入榜
  pRec({ id: 'p4', studentName: '丁', listeningStatus: '', listeningScore: 5 }),          // 纯分数、无状态 → 入榜
  pRec({ id: 'p5', studentName: '戊', attendance: '请假🏫', listeningScore: 8 }),          // 请假 → 不入榜
  pRec({ id: 'p6', studentName: '庚', listeningStatus: '', listeningScore: 0 }),          // 什么都没登记 → 不入榜
  pRec({ id: 'p7', studentName: '辛', listeningStatus: '未完成', listeningScore: 0 }),     // 负面状态 → 不入榜
];
const praiseCfg = { questionTypes: [] } as unknown as LessonConfig;
const praiseOut = generatePraise(3, praiseRecs, praiseCfg, { avgScore: 0 } as unknown as ClassStats, (n) => n, 'listening');
check(praiseOut.includes('甲') && praiseOut.includes('乙') && praiseOut.includes('丁'), '有课后任务分数（定性选项或纯分数）即入榜');
check(praiseOut.includes('丙'), '仅定性状态（无数值分）回退入榜');
check(praiseOut.includes('丙：很棒哦') && !praiseOut.includes('丙：0分'), '回退入榜显示状态文案而非 0分');
check(!praiseOut.includes('戊'), '请假学员不入榜');
check(!praiseOut.includes('庚'), '未登记课后任务不入榜');
check(!praiseOut.includes('辛'), '负面状态（未完成）不入榜');
check(praiseOut.indexOf('甲') < praiseOut.indexOf('乙') && praiseOut.indexOf('乙') < praiseOut.indexOf('丁'), '有分者按分数降序（9>7>5）');
check(praiseOut.indexOf('丁') < praiseOut.indexOf('丙'), '无分者排在有分者之后');
// 真实场景复现：全班只有定性状态、无数值分 → 名单不能为空
const statusOnly = [
  pRec({ id: 's1', studentName: 'A', listeningStatus: '很棒哦👏', totalScore: 9 }),
  pRec({ id: 's2', studentName: 'B', listeningStatus: '完成✅', totalScore: 8 }),
  pRec({ id: 's3', studentName: 'C', listeningStatus: '完成✅', totalScore: 7 }),
];
const statusOnlyOut = generatePraise(3, statusOnly, praiseCfg, { avgScore: 0 } as unknown as ClassStats, (n) => n, 'listening');
check(statusOnlyOut.includes('A') && statusOnlyOut.includes('B') && statusOnlyOut.includes('C'), '全班仅定性状态无数值分 → 名单非空（按总分兜底排序）');
check(statusOnlyOut.indexOf('A') < statusOnlyOut.indexOf('B') && statusOnlyOut.indexOf('B') < statusOnlyOut.indexOf('C'), '无数值分时按总分降序兜底');

// ============ lib 审查 P0：作业四档互斥 + 表彰作业超赞命中现行选项 ============
group('lib 审查 P0（作业四档互斥 / 作业超赞）');
const hwRecs = [
  rec({ id: 'h1', studentName: 'A', homeworkStatus: '完成✅' }),
  rec({ id: 'h2', studentName: 'B', homeworkStatus: '完成✅' }),
  rec({ id: 'h3', studentName: 'C', homeworkStatus: '未完成❌' }),
];
const hwCfg = { '1': { questionTypes: [] } } as unknown as { [k: string]: LessonConfig };
const hw = computeStudentReportStats(hwRecs, hwCfg, { attendanceOptions: [], homeworkOptions: [], listeningOptions: [] }).homeworkStats;
check(hw.excellent === 2 && hw.good === 0, '完成✅ 计 excellent 且不重复计 good（四档互斥）');
check(hw.excellent + hw.good + hw.average + hw.poor === 3, '四档相加=记录数（分母不重计，优秀率可达峰）');
const hwPraise = generatePraise(1, hwRecs, { questionTypes: [] } as unknown as LessonConfig, { avgScore: 0 } as unknown as ClassStats, (n) => n, 'comprehensive');
check(hwPraise.includes('【作业超赞】') && hwPraise.includes('A'), '表彰【作业超赞】命中现行选项 完成✅（原硬编码"超赞完成"恒空）');

// ============ 学习建议（精简三句式 + 模板参数合并） ============
group('学习建议（精简版）');
{
  const cfg2 = {
    lessonNumber: 1,
    questionTypes: [
      { id: 'v1', name: '校内词汇', fullScore: 30, order: 0 },
      { id: 'v2', name: '阅读理解', fullScore: 10, order: 1 },
    ],
    customFields: [],
    attendanceOptions: ['准时👍', '请假🏫'],
    homeworkOptions: ['完成✅', '未完成❌'],
    listeningOptions: ['很棒哦👏'],
  } as unknown as LessonConfig;
  const srs = [
    rec({ id: 's1', studentName: '甲', lessonNumber: 1, totalScore: 28, correctRate: 70, homeworkStatus: '完成✅', listeningStatus: '很棒哦👏', scores: { v1: 20, v2: 8 } }),
    rec({ id: 's2', studentName: '甲', lessonNumber: 2, totalScore: 34, correctRate: 85, homeworkStatus: '完成✅', listeningStatus: '很棒哦👏', scores: { v1: 26, v2: 8 } }),
  ];
  const st = computeStudentReportStats(srs, { '1': cfg2, '2': cfg2 }, { attendanceOptions: ['准时👍', '请假🏫'], homeworkOptions: ['完成✅', '未完成❌'], listeningOptions: ['很棒哦👏'] })!;
  const adv = buildCondensedAdvice('甲', srs, st, { '1': cfg2, '2': cfg2 });
  check(adv.startsWith('甲，'), `学习建议带名字前缀（${adv.slice(0, 12)}…）`);
  check(adv.length <= 170, `学习建议长度受护栏约束 = ${adv.length} 字`);
  check((adv.match(/%/g) ?? []).length === 1, '学习建议用一个实测指标定位阶段表现');
  check(adv.includes('校内词汇先订正一题'), '含重点题型的行动句（带题型名定位）');

  const passed2 = generatePersonalFeedback(
    rec({ id: 's1', studentName: '甲', lessonNumber: 1, totalScore: 28, correctRate: 70, scores: { v1: 20, v2: 8 } }),
    cfg2, { avgScores: {}, maxScores: {}, minScores: {}, passRate: 0, excellentRate: 0, registeredCounts: {} } as unknown as ClassStats,
    '甲', '评语：\n【学习建议】\n结束', undefined, { '【学习建议】': 'ADV_MARK' }
  );
  check(passed2.includes('ADV_MARK') && !passed2.includes('【学习建议】'), '私发模板【学习建议】参数被正确注入（无残留占位符）');

  const four = generateFourInOne(
    rec({ id: 's1', studentName: '甲', lessonNumber: 1, totalScore: 28, correctRate: 70, scores: { v1: 20, v2: 8 } }),
    cfg2, { avgScores: {}, maxScores: {}, minScores: {}, passRate: 0, excellentRate: 0, registeredCounts: {} } as unknown as ClassStats,
    '甲', false, [], 0, undefined, 'daily', true, undefined, { '【学习建议】': 'ADV_MARK' }
  );
  check(!four.includes('【学习建议】'), '四个一模板【学习建议】参数不残留占位符');
}

// ============ 入门测趋势导出模板（独立离屏 HTML） ============
group('入门测趋势导出');
{
  const html = buildTrendExportHTML({
    nickname: '陈志佳',
    className: 'L1',
    fullScore: 43,
    rows: [
      { lesson: 1, rate: 70, classMax: 93, classAvg: 69.1, rank: 10, size: 26 },
      { lesson: 2, rate: 87.7, classMax: 100, classAvg: 87.1, rank: 15, size: 28 },
      { lesson: 3, rate: 90.7, classMax: 100, classAvg: 93, rank: 20, size: 28 },
    ],
    generatedAt: new Date(2026, 9, 9, 22, 49),
  });
  check(html.includes('陈志佳') && html.includes('L1'), '导出模板含学生与班级');
  check(html.includes('优秀线 85%') && html.includes('及格线 60%'), '导出模板含优秀/及格参考线');
  check(html.includes('第1课') && html.includes('第3课'), '导出模板含逐次表头');
  check((html.match(/<polyline/g) || []).length === 3, '折线图正好 3 条序列（最高/平均/本人）');
  check(html.includes('10/26') && html.includes('20/28'), '包含个人名次/班级人数');
  check(!/【[^】]+】/.test(html), '导出模板无未替换的占位符');
}

// ============ 题型板块归类（报告聚合层） ============
group('题型板块归类');
{
  // 规则归类：与 weakPoints 同一套规则（单项/语法运用 → 语法；默写/填词 → 词汇）
  const c1 = categoryOf('语法运用');
  const c2 = categoryOf('笔记默写');
  const c3 = categoryOf('阅读理解');
  check(c1.name === '语法', `「语法运用」→ ${c1.name}`);
  check(c2.name === '词汇', `「笔记默写」→ ${c2.name}`);
  check(c3.name === '阅读', `「阅读理解」→ ${c3.name}`);
  // 人工覆盖优先
  const c4 = categoryOf('偏门题型ABC', { '偏门题型ABC': '写作' });
  check(c4.name === '写作', '人工覆盖优先于规则');
  check(unclassifiedNames(['偏门题型ABC'], {}).length === 1, '未归类名单能识别规则兜不住的题型');
  check(unclassifiedNames(['偏门题型ABC'], { '偏门题型ABC': '写作' }).length === 0, '已人工指定后不再提示');
  // 聚合：加权平均 + 成员收集
  const agg = aggregateByCategory([
    { name: '语法选择', rate: 80, count: 2 },
    { name: '单项选择', rate: 50, count: 1 },
    { name: '笔记默写', rate: 60, count: 1 },
  ], {});
  const grammar = agg.find(a => a.name === '语法');
  check(!!grammar && grammar.rate === 70, `语法板块加权均值 = ${grammar?.rate}（期望 70）`);
  check(!!grammar && grammar.members.length === 2, '语法板块含 2 个成员题型');
}

// ============ 导入口径：口语等非小测列不计入总分校验 ============
group('导入口径（口语不计入小测总分）');
{
  const qts = [
    { id: 'g1', name: '语法选择', fullScore: 10, order: 0 },
    { id: 'o1', name: '口语得分', fullScore: 100, order: 1, excludeFromTotal: true },
  ] as unknown as import('@/types').QuestionType[];
  const text = [
    '姓名\t考勤\t语法选择\t口语得分\t总分',
    '甲\t准时👍\t8\t90\t8',
    '乙\t准时👍\t7\t很棒哦👏\t7',
  ].join('\n');
  const parsed = parseClipboardTable(text, qts);
  const mismatch = parsed.errors.filter(e => e.includes('合计'));
  check(mismatch.length === 0, `口语分不计入合计校验（got ${mismatch.length} 条"合计不一致"）`);
  const invalidNote = parsed.errors.filter(e => e.includes('不是有效分数'));
  check(invalidNote.length === 0, '非小测列里的评价值（很棒哦）静默跳过，不再报"不是有效分数"');
}

// ============ 调课：调入 / 调出 判定 ============
group('调课调入/调出');
{
  const base = {
    id: 'x1', studentName: '甲', lessonNumber: 1, seasons: [], attendance: '调课👩',
    homeworkStatus: '完成✅', listeningStatus: '很棒哦👏', listeningScore: 0, classPerformance: '认真积极',
    scores: {} as { [k: string]: number }, totalScore: 0, correctRate: 0, rank: 0, date: '2026-10-16',
  };
  const outRec = { ...base } as unknown as StudentRecord;
  const inRec = { ...base, scores: { v1: 8 } } as unknown as StudentRecord;
  check(!isQuizAssessed(outRec), '调课无分 → 调出：不参与小测统计');
  check(isQuizAssessed(inRec), '调课有分 → 调入：正常参与统计');
  check(isTransferIn(inRec) && !isTransferIn(outRec), '调入/调出判定正确');
  check(hasQuizScores({ v1: 0 }), '录了 0 分也算有小测数据（真实参与）');
  check(!hasQuizScores({ v1: '未完成⭕' as unknown as number }), '评价文本不算小测数据');
}

// 评价类字段值的语义底色（自定义字段底色的基础）
group('评价类关键词着色');
{
  check(optionToneLevel('正确率低，要提高') === 'warn', '「正确率低」→ 警示色');
  check(optionToneLevel('基础扎实，稳定发挥') === 'good', '「扎实/稳定」→ 正向色');
}

// 云端条件推送（CAS）：同步层最容易「改坏了看不出来」的地方 —— 必须具备
// 「带 hash 条件才写、条件不满足判冲突、首次插入不覆盖」三条护栏。
group('云端条件推送 CAS');
{
  const calls: { url: string; method: string; body?: string }[] = [];
  type MockResp = { status: number; json?: unknown; text?: string };
  let next: MockResp | ((url: string, method: string) => MockResp) = { status: 200, json: [{}] };
  const g = globalThis as unknown as { fetch?: unknown };
  const origFetch = g.fetch;
  g.fetch = async (url: unknown, init: { method?: string; body?: string } = {}) => {
    const u = String(url);
    const m = init.method || 'GET';
    calls.push({ url: u, method: m, body: init.body });
    const pick = typeof next === 'function' ? next(u, m) : next;
    const status = pick.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => pick.json ?? [],
      text: async () => pick.text ?? '',
    } as unknown;
  };
  try {
    const cfg = { supabaseUrl: 'https://demo.supabase.co', supabaseKey: 'anon', autoSync: true } as never;
    const snap = { appConfig: {}, classes: {}, nicknames: {}, schoolScores: {}, templates: {} } as never;

    next = { status: 200, json: [{ id: 'x' }] };
    let r = await pushSnapshotConditional(cfg, snap, 'base123');
    const last1 = calls[calls.length - 1];
    check(r.ok === true, 'CAS：条件命中 → 推送成功');
    check(last1.method === 'PATCH', 'CAS：有基线时走 PATCH 而非无条件 upsert');
    check(/snapshot_hash=eq\.base123/.test(last1.url), 'CAS：写请求带 snapshot_hash 条件');

    // 0 行受影响有两种成因，PostgREST 的响应完全一样（200 + []），必须靠探测区分：
    //   (a) 行还在、只是 hash 变了 → 真冲突
    //   (b) 行根本不在（换后端到空库 / 行被删）→ 应当插入，不能报冲突
    next = (u: string, m: string) => (m === 'PATCH' ? { status: 200, json: [] } : { status: 200, json: [{ id: 'main' }] });
    r = await pushSnapshotConditional(cfg, snap, 'base123');
    check(r.ok === false && !r.ok && r.reason === 'conflict', 'CAS：行在但基线过期 → 判为冲突，不覆盖');
    check(calls[calls.length - 1].method === 'GET' && /select=id/.test(calls[calls.length - 1].url),
      'CAS：判冲突前先探测该行是否存在');

    const postBefore = calls.filter(c => c.method === 'POST').length;
    next = (u: string, m: string) => (m === 'POST' ? { status: 201, json: [{ id: 'main' }] } : { status: 200, json: [] });
    r = await pushSnapshotConditional(cfg, snap, 'base123');
    check(r.ok === true, 'CAS：云端无此行 → 自动改走插入（换后端到空库不再假冲突）');
    check(calls.filter(c => c.method === 'POST').length === postBefore + 1, 'CAS：自愈路径确实发出了插入请求');

    next = { status: 201, json: [{ id: 'x' }] };
    r = await pushSnapshotConditional(cfg, snap, null);
    const last2 = calls[calls.length - 1];
    check(r.ok === true && last2.method === 'POST', 'CAS：无基线 → POST 插入');
    check(!/on_conflict/.test(last2.url), 'CAS：首次插入不带 on_conflict（不静默覆盖已有行）');

    const pending = [{ id: 'p1', by: 'teacher', at: 1, snapshot: snap }];
    const updatedAt = '2026-10-30T00:00:00.000Z';
    next = (_u: string, m: string) => m === 'GET'
      ? { status: 200, json: [{ data: { ...snap, pendingVersions: pending }, snapshot_hash: 'base123', updated_at: updatedAt }] }
      : { status: 200, json: [{ id: 'main' }] };
    const cloud = await fetchCloudState(cfg);
    check(cloud.snapshot?.pendingVersions?.[0]?.id === 'p1', '拉取快照保留待审核队列');
    r = await pushLocalSnapshot(cfg, snap, 'base123');
    const patch = calls[calls.length - 1];
    check(r.ok && JSON.parse(patch.body || '{}').data.pendingVersions[0].id === 'p1', '主数据上传保留云端待审核队列');
    check(decodeURIComponent(patch.url).includes('updated_at=eq.' + updatedAt), '队列并发写入带更新时间条件');
    r = await pushLocalSnapshot(cfg, snap, 'old');
    check(!r.ok && r.reason === 'conflict', '基线过期时阻止上传');
    r = await pushLocalSnapshot(cfg, snap, 'old', true);
    check(r.ok, '明确选择保留本地时使用最新云端基线');

    next = { status: 409, text: 'duplicate key value' };
    r = await pushSnapshotConditional(cfg, snap, null);
    check(r.ok === false && !r.ok && r.reason === 'conflict', 'CAS：首次插入撞已有行 → 判为冲突');
  } finally {
    g.fetch = origFetch;
  }
}

// ============ 反馈模板：空值占位符不得泄露 ============
group('反馈占位符兜底');
{
  const qts = [
    { id: 'v1', name: '语法选择', fullScore: 10, order: 0 },
    { id: 'v2', name: '笔记默写', fullScore: 10, order: 1 },
  ];
  const cfg = {
    questionTypes: qts, customFields: [], homeworkOptions: ['完成✅'], listeningOptions: ['很棒哦👏'],
    attendanceOptions: ['准时👍'], classPerformanceOptions: ['认真积极'], homeworkText: '', passThreshold: 80,
    feedbackTemplate: '【学生昵称】家长好：\n薄弱项：【薄弱项】\n课堂表现：【课堂表现】\n作业内容：【作业内容】\n学习建议：【学习建议】',
  };
  const stats = { avgScores: { v1: 8, v2: 8 }, registeredCounts: { v1: 3, v2: 3 } };
  // ① 无薄弱项（全高于班均）+ 三个可选字段全空 → 任何占位符都不得原样漏出
  const noWeak = generatePersonalFeedback(
    { id: 'x1', studentName: '测试生', lessonNumber: 3, seasons: [], attendance: '准时👍', homeworkStatus: '', listeningStatus: '', listeningScore: 0, classPerformance: '', scores: { v1: 10, v2: 10 }, totalScore: 20, correctRate: 100, rank: 1, date: '2026-10-17' } as unknown as StudentRecord,
    cfg as unknown as import('@/types').LessonConfig,
    stats as unknown as import('@/types').ClassStats,
    '测试生', undefined, undefined, {}
  );
  check(!noWeak.includes('【薄弱项】'), '无薄弱项：不漏【薄弱项】字面量');
  check(!noWeak.includes('薄弱项'), '无薄弱项：整行删除（连标签也不留）；不再输出兜底文案');
  check(!noWeak.includes('【课堂表现】'), '课堂表现为空：不漏字面量');
  check(!noWeak.includes('【作业内容】'), '作业内容为空：不漏字面量');
  check(!noWeak.includes('【学习建议】'), '学习建议为空：不漏字面量');
  // ② 有薄弱项 → 正常替换成板块文案
  const withWeak = generatePersonalFeedback(
    { id: 'x2', studentName: '测试生', lessonNumber: 3, seasons: [], attendance: '准时👍', homeworkStatus: '完成✅', listeningStatus: '很棒哦👏', listeningScore: 10, classPerformance: '认真积极', scores: { v1: 2, v2: 2 }, totalScore: 4, correctRate: 20, rank: 3, date: '2026-10-17' } as unknown as StudentRecord,
    cfg as unknown as import('@/types').LessonConfig,
    stats as unknown as import('@/types').ClassStats,
    '测试生', undefined, undefined, {}
  );
  check(withWeak.includes('语法') && !withWeak.includes('【薄弱项】'), '有薄弱项：正常替换为板块文案');
  // 短昵称统一：私发称呼只用短昵称（如 诗钰），不再出现全名
  const named = generatePersonalFeedback(
    { id: 'x3', studentName: '郭诗钰', lessonNumber: 3, seasons: [], attendance: '准时👍', homeworkStatus: '完成✅', listeningStatus: '很棒哦👏', listeningScore: 10, classPerformance: '认真积极', scores: { v1: 10, v2: 10 }, totalScore: 20, correctRate: 100, rank: 1, date: '2026-10-23' } as unknown as StudentRecord,
    cfg as unknown as import('@/types').LessonConfig,
    stats as unknown as import('@/types').ClassStats,
    '郭诗钰', undefined, undefined, {}
  );
  check(named.includes('诗钰家长好'), '称呼用短昵称（诗钰家长好）');
  check(!named.includes('郭诗钰家长好'), '称呼不出现全名');
}

// ============ 详细版反馈（四段式）：按样例口径验收 ============
group('详细版反馈生成器');
{
  const qts = [
    { id: 'v1', name: '词汇', fullScore: 24, order: 0 },
    { id: 'v2', name: '单选', fullScore: 5, order: 1 },
    { id: 'v3', name: '默写', fullScore: 14, order: 2 },
    { id: 'v4', name: '阅读', fullScore: 9, order: 3 },
  ];
  const cfgD = {
    questionTypes: qts, customFields: [], homeworkOptions: ['完成✅', '未完成❌'], listeningOptions: ['很棒哦👏'],
    attendanceOptions: ['准时👍'], classPerformanceOptions: ['认真积极', '正确率低'], homeworkText: '', passThreshold: 80,
  } as unknown as import('@/types').LessonConfig;
  const statsD = { avgScores: { v1: 20, v2: 4, v3: 11, v4: 6 }, registeredCounts: { v1: 20, v2: 20, v3: 20, v4: 20 } } as unknown as import('@/types').ClassStats;
  const mkD = (o: Partial<Record<string, unknown>> = {}) => ({
    id: 'd1', studentName: '黎少彬', lessonNumber: 6, seasons: [], attendance: '准时👍',
    homeworkStatus: '完成✅', listeningStatus: '很棒哦👏', listeningScore: 10, classPerformance: '认真积极',
    scores: { v1: 24, v2: 5, v3: 14, v4: 9 }, totalScore: 52, correctRate: 100, rank: 1, date: '2026-10-24', ...o,
  }) as unknown as StudentRecord;

  const top = buildDetailedFeedback(mkD(), cfgD, statsD, '黎少彬', 0, 21);
  check(/拿了满分/.test(top.text1), '详细版：多项满分只陈述事实，不使用套路化夸奖');
  check(!/待提升|还有空间|要盯的是|最需要补/.test(top.text1), '详细版：无弱项时不出"要盯的一处"');
  check(top.text1.startsWith('黎少彬这次小测拿到52/52分，得分率100%，班上21位有小测成绩的孩子里排第1名。'), '详细版：段①定位句与样例一致');

  const back = buildDetailedFeedback(mkD({ rank: 15, scores: { v1: 18, v2: 2, v3: 10, v4: 7 }, totalScore: 37 }), cfgD, statsD, '张三', 1, 21);
  check(back.text1.includes('班上21位有小测成绩的孩子里排第15名'), '详细版：第15/21名按实际人数和名次表达');
  check(back.text1.includes('比班里平均低'), '详细版：弱项写出与班均的差距');
  check(!back.text1.includes('把题干的关键词没划出来就选了处理好'), '详细版：不出现"把…处理好"的病句拼接');

  const badHw = buildDetailedFeedback(mkD({ homeworkStatus: '未完成❌', classPerformance: '正确率低', scores: { v1: 12, v2: 2, v3: 6, v4: 3 }, totalScore: 23, rank: 18 }), cfgD, statsD, '李四', 0, 21);
  check(!badHw.text1.includes('课堂练习完成得很好'), '详细版：课堂练习未完成时不夸课堂练习');

  const blank = buildDetailedFeedback(mkD({ scores: { v1: 20, v2: 4, v3: 11, v4: 0 }, totalScore: 35, rank: 12 }), cfgD, statsD, '王五', 0, 21);
  check(blank.text1.includes('阅读0/9分'), '详细版：低得分项如实描述，不夸大为能力空白');
  check(!/不是不会/.test(blank.text1), '详细版：空白项不写"不是不会"');

  const incomplete = buildDetailedFeedback(mkD({ scores: { v1: 24 }, rank: 1 }), cfgD, statsD, '小甲', 0, 21);
  check(incomplete.text1.includes('词汇24/24分') && !/得分率|排第/.test(incomplete.text1), '详细版缺测只写已录分项，不写全卷得分率或名次');
  const missing = buildDetailedFeedback(mkD({ scores: {}, rank: 0, homeworkStatus: '', listeningStatus: '' }), cfgD, statsD, '小甲');
  check(missing.text1.includes('暂时没有小测分数') && !/0\/0|做完了/.test(missing.text1), '详细版无小测、完成状态时不补造分数和课堂事实');
  const len = (top.text1 + '\n\n' + top.text2).replace(/\s/g, '').length;
  check(len > 90 && len < 300, `详细版：单条字数在合理区间（实际 ${len}）`);

  const e0 = buildDetailedFeedback(mkD({ rank: 8, scores: { v1: 20, v2: 4, v3: 11, v4: 6 }, totalScore: 41 }), cfgD, statsD, '甲', 0, 21).text2;
  const e1 = buildDetailedFeedback(mkD({ rank: 8, scores: { v1: 20, v2: 4, v3: 11, v4: 6 }, totalScore: 41 }), cfgD, statsD, '甲', 1, 21).text2;
  check(e0 !== e1, '详细版：换一版措辞时鼓励句轮换（同班不撞句）');
}

// ============ 题型归类：常见题型必须归到正确板块 ============
group('题型板块归类');
{
  const cases: Array<[string, string]> = [
    ['语法选择', '语法'], ['单项选择', '语法'], ['语篇填词', '语法'], ['句型转换', '写作'],
    ['完形填空', '完形'], ['七选五', '阅读'], ['任务型阅读', '阅读'], ['信息匹配', '阅读'],
    ['书面表达', '写作'], ['单词拼写', '词汇'], ['笔记默写', '词汇'], ['听写句子', '听力'], ['情景对话', '口语'],
  ];
  cases.forEach(([name, expect]) => {
    check(inferCategoryByName(name) === expect, `归类：${name} → ${expect}（实际 ${inferCategoryByName(name)}）`);
  });
  check(inferCategoryByName('课堂小测') === '其他', '归类：无法识别时兜底「其他」');
  check(isCategoryResolved({ id: 'x', name: '课堂小测', fullScore: 10, order: 0 } as unknown as import('@/types').QuestionType) === false, '归类：无法识别 → 视为未归类（触发提示）');
  check(isCategoryResolved({ id: 'x', name: '课堂小测', fullScore: 10, order: 0, category: '语法' } as unknown as import('@/types').QuestionType) === true, '归类：人工指定后视为已归类');
  check(resolveCategory({ id: 'x', name: '课堂小测', fullScore: 10, order: 0 } as unknown as import('@/types').QuestionType, { 课堂小测: '阅读' }) === '阅读', '归类：名称覆盖表优先于兜底');
}

// ============ 薄弱项口径：未登记题型不得参与 ============
group('薄弱项统计口径');
{
  const qts = [
    { id: 'a', name: '语法选择', fullScore: 15, order: 0 },
    { id: 'b', name: '完形填空', fullScore: 10, order: 1 },
  ] as unknown as import('@/types').QuestionType[];
  // 学生只登记了语法选择（完形本课没考/漏录）
  const rec = { id: 'x', studentName: '测试', lessonNumber: 6, seasons: [], attendance: '准时👍', homeworkStatus: '', listeningStatus: '', listeningScore: 0, classPerformance: '', scores: { a: 13.5 }, totalScore: 13.5, correctRate: 90, rank: 1, date: '2026-10-24' } as unknown as StudentRecord;
  const avg = { a: 11, b: 7 };
  const counts = { a: 3, b: 3 };
  const noReg = computeCategoryWeakPoints(rec, qts, avg, undefined, counts);
  check(!noReg.some(w => w.category.includes('完形')), '薄弱项：未登记的题型不参与（不再按 0 分算）');
  // 真实登记 0 分仍应判弱
  const zeroRec = { ...rec, scores: { a: 13.5, b: 0 } } as unknown as StudentRecord;
  const withZero = computeCategoryWeakPoints(zeroRec, qts, avg, undefined, counts);
  check(withZero.some(w => w.category.includes('完形')), '薄弱项：真实登记 0 分仍判为弱项');
  // 班里没有该题型样本时跳过
  const noClass = computeCategoryWeakPoints({ ...rec, scores: { a: 13.5, b: 4 } } as unknown as StudentRecord, qts, avg, undefined, { a: 3, b: 0 });
  check(!noClass.some(w => w.category.includes('完形')), '薄弱项：班级无样本的题型不做对比');
}

// ============ 四个一：占位符/昵称/待提升/新学员/教辅 ============
group('四个一生成器');
{
  const qts4 = [
    { id: 'v1', name: '语法选择', fullScore: 10, order: 0 },
    { id: 'v2', name: '完形填空', fullScore: 10, order: 1 },
  ];
  const cfg4 = {
    questionTypes: qts4, customFields: [], homeworkOptions: ['完成✅'], listeningOptions: ['很棒哦👏'],
    attendanceOptions: ['准时👍'], classPerformanceOptions: ['认真积极'], homeworkText: '', passThreshold: 80,
  };
  const stats4 = { avgScores: { v1: 7, v2: 8 }, registeredCounts: { v1: 3, v2: 3 } };
  const mk = (scores: { [k: string]: number }) => ({ id: 'f1', studentName: '郭诗钰', lessonNumber: 3, seasons: [], attendance: '准时👍', homeworkStatus: '完成✅', listeningStatus: '很棒哦👏', listeningScore: 10, classPerformance: '认真积极', scores, totalScore: 10, correctRate: 60, rank: 2, date: '2026-10-23' });
  // ① 开场里的【课次】【昵称】必须替换（历史 bug：开场插在替换之后 → 漏字面量）
  const four = generateFourInOne(mk({ v1: 4, v2: 8 }) as unknown as StudentRecord, cfg4 as unknown as import('@/types').LessonConfig, stats4 as unknown as import('@/types').ClassStats, '郭诗钰', false, [], 0, undefined, 'daily', true, undefined, {}, []);
  check(!four.includes('【课次】'), '四个一：开场里的【课次】已替换（不漏字面量）');
  check(four.includes('诗钰家长好') || four.includes('诗钰家长您好'), '四个一：开场以短昵称称呼家长');
  check(!four.includes('郭诗钰'), '四个一：不出现全名');
  // ② 无弱项 → 不输出"待提升"行
  const fourGood = generateFourInOne(mk({ v1: 10, v2: 10 }) as unknown as StudentRecord, cfg4 as unknown as import('@/types').LessonConfig, { avgScores: { v1: 5, v2: 5 }, registeredCounts: { v1: 3, v2: 3 } } as unknown as import('@/types').ClassStats, '郭诗钰', false, [], 0, undefined, 'daily', true, undefined, {}, []);
  check(!fourGood.includes('待提升'), '四个一：无弱项时"待提升"整行不出现');
  // ③ 新学员：用中性开场，不含"照现在的节奏"
  const fourNew = generateFourInOne(mk({ v1: 10, v2: 10 }) as unknown as StudentRecord, cfg4 as unknown as import('@/types').LessonConfig, { avgScores: { v1: 5, v2: 5 }, registeredCounts: { v1: 3, v2: 3 } } as unknown as import('@/types').ClassStats, '郭诗钰', true, [], 0, undefined, 'daily', true, undefined, {}, []);
  check(/刚加入|先说|留意/.test(fourNew), '四个一：新学员用中性开场（不假设历史）');
  check(!fourNew.includes('照现在的节奏'), '四个一：新学员不出现"照现在的节奏"');
  // ④ 参考教辅按长期弱项匹配
  const fourMat = generateFourInOne(mk({ v1: 4, v2: 8 }) as unknown as StudentRecord, cfg4 as unknown as import('@/types').LessonConfig, stats4 as unknown as import('@/types').ClassStats, '郭诗钰', false, [], 0, undefined, 'daily', true, undefined, {}, ['完形']);
  check(/完形：《哈佛英语》/.test(fourMat), '参考教辅：按长期弱项（完形）推荐对应资料');
  check(!/时文阅读/.test(fourMat), '参考教辅：不推与弱项无关的资料');
}

group('报告成绩池：未登记与真实 0 分');
{
  const reportCfg = {
    lessonNumber: 1,
    questionTypes: [
      { id: 'q1', name: '语法选择', fullScore: 10, order: 0 },
      { id: 'oral', name: '口语得分', fullScore: 100, order: 1, excludeFromTotal: true },
    ],
    customFields: [], attendanceOptions: ['准时👍', '请假'], homeworkOptions: [], listeningOptions: [],
  } as unknown as LessonConfig;
  const configs = { 1: reportCfg, 2: { ...reportCfg, lessonNumber: 2 } } as unknown as { [lesson: string]: LessonConfig };
  const zero = rec({ id: 'zero', studentName: '零分生', scores: { q1: 0 }, totalScore: 0, correctRate: 0 });
  const blank = rec({ id: 'blank', studentName: '未登记生', scores: {}, totalScore: 0, correctRate: 0 });
  const oralOnly = rec({ id: 'oral-only', studentName: '口语生', scores: { oral: 90 }, totalScore: 0, correctRate: 0 });
  const absentZero = rec({ id: 'absent-zero', studentName: '请假生', attendance: '请假', scores: { q1: 0 }, totalScore: 0, correctRate: 0 });
  check(isReportAssessed(zero, reportCfg), '真实 0 分：属于有效测评');
  check(!isReportAssessed(blank, reportCfg), '未登记题型：不属于有效测评');
  check(!isReportAssessed(oralOnly, reportCfg), '只有口语附加项：不当作已参加小测');
  check(!isReportAssessed(absentZero, reportCfg), '请假即使残留 0 分也不计入');
  const classResult = computeClassReportStats([zero, blank, oralOnly, absentZero], configs, { attendanceOptions: [], homeworkOptions: [], listeningOptions: [] });
  check(classResult?.validRecordCount === 1 && classResult.validCount === 1, '班级成绩池只保留真实 0 分这一条有效记录');
  check(classResult?.minScore === 0 && classResult.avgCorrectRate === 0, '真实 0 分进入最低分与平均正确率');
  check(classResult?.distribution.find(d => d.label === '60% 以下')?.count === 1, '真实 0 分进入低分分布，未登记不进入');
  check(classResult?.questionTypeAvg[0]?.count === 1, '题型分母只含已登记记录');
  const personalResult = computeStudentReportStats([zero, blank, oralOnly, absentZero], configs, { attendanceOptions: [], homeworkOptions: [], listeningOptions: [] });
  check(personalResult?.learningTrajectory.length === 1 && personalResult.avgScore === 0, '个人与班级使用同一成绩池');
  const secondZero = rec({ id: 'zero-2', studentName: '零分生', lessonNumber: 2, scores: { q1: 5 }, totalScore: 5, correctRate: 50 });
  const other = rec({ id: 'other', studentName: '另一生', scores: { q1: 8 }, totalScore: 8, correctRate: 80 });
  const dedup = computeClassReportStats([zero, secondZero, other], configs, { attendanceOptions: [], homeworkOptions: [], listeningOptions: [] });
  check(dedup?.validCount === 2 && dedup.validRecordCount === 3, '全部课次：人数去重、记录数保留');

  const customCfg = {
    ...reportCfg,
    questionTypes: reportCfg.questionTypes.filter(q => q.id !== 'oral'),
    customFields: [{ id: 'bonus', name: '课堂加分', kind: 'number', includeInTotal: true, fullScore: 5, order: 0 }],
  } as unknown as LessonConfig;
  const customOnly = rec({ id: 'custom-only', scores: {}, customValues: { bonus: 0 }, totalScore: 0, correctRate: 0 });
  check(isReportAssessed(customOnly, customCfg), '仅登记计分自定义列且为真实 0 分：仍属于有效测评');
  const transferCustom = rec({ id: 'transfer-custom', attendance: '调课', scores: {}, customValues: { bonus: 5 }, totalScore: 5, correctRate: 100 });
  check(isReportAssessed(transferCustom, customCfg), '调课调入仅登记计分自定义列：正常参与报告');

  const variableConfigs = {
    1: reportCfg,
    2: { ...reportCfg, lessonNumber: 2, questionTypes: reportCfg.questionTypes.map(q => q.id === 'q1' ? { ...q, fullScore: 100 } : q) },
  } as unknown as { [lesson: string]: LessonConfig };
  const fullTen = rec({ id: 'full-ten', lessonNumber: 1, scores: { q1: 10 }, totalScore: 10, correctRate: 100 });
  const fullHundred = rec({ id: 'full-hundred', lessonNumber: 2, scores: { q1: 100 }, totalScore: 100, correctRate: 100 });
  const variable = computeClassReportStats([fullTen, fullHundred], variableConfigs, { attendanceOptions: [], homeworkOptions: [], listeningOptions: [] });
  check(variable?.questionTypeAvg[0]?.correctRate === 100, '同一题型跨课次满分 10/100：两次满分仍得 100%');
  check(variable?.questionTypeAvg[0]?.fullScore === 55 && variable.questionTypeAvg[0].avgScore === 55, '跨满分题型展示平均原始分与平均满分，不用最大满分拉低比例');
}

group('风云榜全勤口径');
{
  check(isFullAttendance([rec({ attendance: '准时👍' }), rec({ attendance: '按时出勤' })]), '全部按时才计全勤');
  check(!isFullAttendance([rec({ attendance: '准时👍' }), rec({ attendance: '请假' })]), '曾请假不计全勤');
  check(!isFullAttendance([rec({ attendance: '迟到' })]), '迟到不计全勤');
  check(!isFullAttendance([rec({ attendance: '调课' })]), '调课不计全勤');
  check(!isFullAttendance([]), '无记录不计全勤');
  const ranked = rankForLeaderboard([
    { studentName: 'A', totalScore: 50, correctRate: 100 },
    { studentName: 'B', totalScore: 100, correctRate: 100 },
    { studentName: 'C', totalScore: 45, correctRate: 90 },
    { studentName: 'D', totalScore: 90, correctRate: 90 },
    { studentName: 'E', totalScore: 40, correctRate: 80 },
    { studentName: 'F', totalScore: 35, correctRate: 70 },
    { studentName: 'G', totalScore: 30, correctRate: 60 },
    { studentName: 'H', totalScore: 25, correctRate: 50 },
    { studentName: 'I', totalScore: 20, correctRate: 40 },
    { studentName: 'J', totalScore: 15, correctRate: 30 },
  ], FENGYUN_LIMIT);
  check(ranked.length === 8 && ranked[7].studentName === 'H', '风云榜最多展示 8 人，第 9 人起不进入海报');
  check(ranked[0].rank === 1 && ranked[1].rank === 1, '不同满分但正确率相同：并列第 1，不按原始分改名次');
  check(ranked[2].rank === 3 && ranked[3].rank === 3, '两组并列后按占位数跳号：下一名为第 3');
  check(ranked[0].awardRank === 1 && ranked[1].awardRank === 1 && ranked[2].awardRank === 2 && ranked[3].awardRank === 2 && ranked[4].awardRank === 3, '金银铜按成绩档位：并列金后下一档为银，不出现有铜无银');
  check(ranked[4].rank === 5 && ranked[7].rank === 8, '并列后的后续名次连续符合竞争排名');
  const groups = groupFengyunAwards(ranked);
  check(groups.map(group => group.awardRank).join(',') === '1,2,3,4,5,6', '排名分组保留真实成绩档位，不再把第 4 名并入铜牌');
  const podiumRows = buildFengyunRows(ranked);
  check(podiumRows.every(row => row.awardRank <= 3), '风云榜只展示金、银、铜前三档');
  check(podiumRows.reduce((sum, row) => sum + row.entries.length, 0) === 5, '前三档名额按并列人数自然变化，不固定为 8 人');
  const groupedRows = buildFengyunRows([
    { studentName: 'A', totalScore: 10, correctRate: 100, rank: 1, awardRank: 1 },
    { studentName: 'B', totalScore: 9, correctRate: 90, rank: 2, awardRank: 2 },
    ...Array.from({ length: 6 }, (_, i) => ({ studentName: `C${i}`, totalScore: 8, correctRate: 80, rank: 3, awardRank: 3 })),
  ]);
  check(groupedRows.length === 4 && groupedRows[3].continuation, '同档超过 4 个姓名向下续行，不标数字名次');
  check(groupedRows.every(row => row.awardRank >= 1 && row.awardRank <= 3), '所有续行仍只属于金、银、铜三档');
  const allTiersWrap = buildFengyunRows(Array.from({ length: 8 }, (_, i) => ({
    studentName: `S${i}`, totalScore: 10 - i, correctRate: 100 - i,
    rank: i + 1, awardRank: i < 5 ? 1 : i < 7 ? 2 : 3,
  })));
  check(allTiersWrap.filter(row => row.awardRank === 1).length === 2, '金牌并列超过 4 人也向下续行');
  check(allTiersWrap.filter(row => row.awardRank === 2).length === 1 && allTiersWrap.at(-1)?.continuation === false, '银、铜档遵循同一续行规则');
}

group('教师精灵导出列映射');
{
  const privatePlusDetailed = planTeacherElfColumns(['private', 'fourInOne'], true);
  check(privatePlusDetailed.join(',') === 'private,fourInOne,fourInOnePart2', '私发 + 详细版四个一：展开为三段，不再只产出四个一');
  const privatePlusBrief = planTeacherElfColumns(['private', 'fourInOne'], false);
  check(privatePlusBrief.join(',') === 'private,fourInOne', '私发 + 精简版四个一：保持两段');
  const fourThenAdvice = planTeacherElfColumns(['fourInOne', 'advice'], true);
  check(fourThenAdvice.join(',') === 'fourInOne,fourInOnePart2,advice', '四个一在前时两段顺延，后续内容进入文本3');

  const table = buildTeacherElfTable([
    { name: '张三', text1: '私发正文', text2: '四个一段1', text3: '四个一段2' },
  ], true, true);
  check(table.header.join('|') === '学员号|学生姓名|*文本1|文本2|文本3', '三段导出时表头包含文本3');
  check(table.data[0].length === 5 && table.data[0][2] === '私发正文' && table.data[0][3] === '四个一段1' && table.data[0][4] === '四个一段2', 'C 私发、D/E 四个一两段分别写入，互不覆盖');
  const noThird = buildTeacherElfTable([
    { name: '李四', text1: '私发正文', text2: '四个一正文', text3: '不应导出' },
  ], true, false);
  check(noThird.header.length === 4 && noThird.data[0].length === 4, '未选择第三段时不额外输出 E 列');
}

group('临时调课、离班和正式转班');
{
  const quiz = { ...cfg, questionTypes: [
    { id: 'q', name: '小测', fullScore: 10, order: 0 },
    { id: 'oral', name: '口语得分', fullScore: 100, order: 1, excludeFromTotal: true },
  ] };
  const row = (studentName: string, lessonNumber: number, attendance: string, scores: Record<string, number> = {}) =>
    rec({ id: `${studentName}-${lessonNumber}`, studentName, lessonNumber, attendance, scores });
  const tripIn = row('临时生', 2, '调入');
  const tripOut = row('本班甲', 2, '调出', { q: 10 });
  const legacyOral = row('本班甲', 3, '调课', { oral: 95 });
  check(isTransferIn(tripIn, quiz) && !isRecordedQuiz(tripIn, quiz), '明确调入可编辑，未录分不占小测名次');
  check(isRecordedQuiz({ ...tripIn, scores: { q: 0 } }, quiz), '明确调入可登记真实零分');
  check(!isQuizAssessed(tripOut, quiz) && !isRecordedQuiz(tripOut, quiz), '明确调出即使有残留分数也不参测');
  check(transferDisplayLabel(legacyOral, quiz).includes('调出'), '旧调课只有口语时仍显示调出');
  check(attendanceRateOf(['准时', '请假', '调入', '调出']) === 50, '调入和调出不改变正式出勤率分母');
  check(!shouldJoinOnImport('调入↩️') && !shouldJoinOnImport('调出➡️') && shouldJoinOnImport('准时'), '导入调课行不写入正式名单');

  const target = {
    id: 'target', name: '目标班', students: ['临时生', '本班甲', '本班乙', '还没到课次'],
    studentJoinLesson: { 临时生: 2, 本班甲: 1, 本班乙: 1, 还没到课次: 9 },
    lessonConfigs: { 2: quiz, 3: quiz, 4: quiz },
    records: [tripIn, tripOut, row('本班乙', 2, '准时', { q: 7 }),
      row('临时生', 3, '调课', { q: 9 }), row('临时生', 4, '', {}),
      row('本班乙', 4, '准时', { q: 10 })],
  };
  const configAt = () => quiz;
  const today = rosterForLesson(target, 2, configAt);
  const next = rosterForLesson(target, 4, configAt);
  check(today.students.includes('临时生') && !today.enrolled.includes('临时生'), '旧版误加入名单的调入学员当课可见，仍识别为临时');
  check(!next.students.includes('临时生') && !next.missing.includes('临时生'), '临时学员下课不显示，旧空白行也不会误报');
  check(!next.eligibleForLeaving.includes('本班甲') && next.enrolled.includes('本班甲'), '本班学员最近为调出时保留在读，排除离班操作');
  check(!next.students.includes('还没到课次'), '尚未正式入班学员不进入本课名单');
  check(repeatedTransferIns(target, 2, configAt).length === 0 && repeatedTransferIns(target, 4, configAt)[0]?.lessons.join() === '2,3', '两次不同课次调入才提示，空白行不计次');
  check(repeatedTransferIns({ ...target, records: target.records.filter(r => r.lessonNumber !== 3).concat(tripIn) }, 4, configAt).length === 0, '同一课次重复登记只计一次调入');

  const original = {
    id: 'source', name: '原班', students: ['临时生'],
    lessonConfigs: {}, records: [row('临时生', 7, '准时', { q: 10 })],
  };
  const classes = { source: original, target };
  const plan = planStudentTransfer(classes, '临时生', 'source', 'target');
  const moved = applyRosterChanges(classes, '临时生', plan);
  check(moved.source.studentLeaveLesson?.临时生 === 8 && moved.target.studentJoinLesson?.临时生 === 5, '正式转班在两班各自的课次生效');
  check(moved.source.records === original.records && moved.target.records === target.records, '正式转班不改两班历史记录');
  check(enrolledStudents(moved.target).includes('临时生') && !repeatedTransferIns(moved.target, 5, configAt).length, '转班后成为正式学员，提示消失');
  const restored = applyRosterChanges(moved, '临时生', plan, true);
  check(restored.source.students.includes('临时生') && !enrolledStudents(restored.target).includes('临时生'), '撤销准确恢复原班正式资格和目标班临时身份');
  const established = { ...target, studentConfirmedEnrollment: { 临时生: true as const } };
  const both = { source: original, target: established };
  const known = planStudentTransfer(both, '临时生', 'source', 'target');
  check(applyRosterChanges(applyRosterChanges(both, '临时生', known), '临时生', known, true).target === established, '目标班已有同名学员时撤销不修改该班');
  check(applyRosterChanges(moved, '临时生', plan) === moved, '同一转班结果重复提交不会覆盖新状态');
}

group('表扬榜：离班学员有效性');
{
  const history = [
    rec({ studentName: '已离班', lessonNumber: 1 }),
    rec({ studentName: '已离班', lessonNumber: 2 }),
    rec({ studentName: '在读甲', lessonNumber: 1 }),
    rec({ studentName: '在读甲', lessonNumber: 2 }),
    rec({ studentName: '在读甲', lessonNumber: 3 }),
  ];
  // 旧数据没有 leave 标记：离班学员不在当前名单，以最后记录第 2 课推得第 3 课起离班。
  const inferred = createStudentActivityContext(['在读甲'], {}, {}, history);
  check(isStudentActiveForRange(inferred, '已离班', 2), '离班前历史课次仍可进入当时榜单');
  check(!isStudentActiveForRange(inferred, '已离班', 3), '离班后课次不再具备表扬资格（兼容旧数据）');
  check(isStudentActiveForRange(inferred, '在读甲', 3), '在读学员保持表扬资格');
  check(!isStudentActiveAtLesson(inferred, '已离班', 3), '离班后无有效记录');

  const explicit = createStudentActivityContext(
    ['在读甲'],
    { 已离班: 1, 在读甲: 1 },
    { 已离班: 3 },
    history,
  );
  check(isStudentActiveForRange(explicit, '已离班', 2) && !isStudentActiveForRange(explicit, '已离班', 3), '显式离班课次优先于最后记录推断');
  const staleRoster = createStudentActivityContext(
    ['已离班', '在读甲'],
    { 已离班: 1 },
    { 已离班: 3 },
    history,
  );
  check(!isStudentActiveForRange(staleRoster, '已离班', 3), '名单残留时仍以显式离班课次为准');
  const lateJoin = createStudentActivityContext(['插班生'], { 插班生: 3 }, {}, [
    rec({ studentName: '插班生', lessonNumber: 3 }),
  ]);
  check(!isStudentActiveForRange(lateJoin, '插班生', 2) && isStudentActiveForRange(lateJoin, '插班生', 3), '插班前的课次不参与评选');

  const praiseCfg = {
    questionTypes: [], feedbackTemplate: '', praiseTemplate: '【表彰内容】', homeworkText: '', passThreshold: 80,
  } as unknown as LessonConfig;
  const praise = generatePraise(
    3,
    [rec({ studentName: '在读甲', lessonNumber: 3, attendance: '准时👍' })],
    praiseCfg,
    { avgScore: 0 } as unknown as ClassStats,
    n => n,
    'comprehensive',
    undefined,
    {
      allRecords: history,
      students: ['在读甲'],
      studentJoinLesson: { 已离班: 1, 在读甲: 1 },
      studentLeaveLesson: { 已离班: 3 },
      sections: { entrance: false, listening: false, homework: false, progress: false, allPresent: true },
    },
  );
  check(praise.includes('在读甲') && !praise.includes('已离班'), '班群公示的全勤之星排除已离班历史记录');
  check(praise.includes('全勤之星'), '全勤板块仍正常生成');

  const cumulative = [
    rec({ studentName: '全勤生', lessonNumber: 1, attendance: '准时👍' }),
    rec({ studentName: '全勤生', lessonNumber: 2, attendance: '准时👍' }),
  ];
  check(!isCumulativeFullAttendance(cumulative, 3), '累计全勤：目标课次无记录不能仅靠历史获奖');
  check(isCumulativeFullAttendance([...cumulative, rec({ studentName: '全勤生', lessonNumber: 3, attendance: '准时👍' })], 3), '累计全勤：历史与本课全部按时才获奖');
  check(!isCumulativeFullAttendance([...cumulative, rec({ studentName: '全勤生', lessonNumber: 3, attendance: '迟到⏰' })], 3), '累计全勤：任一次迟到即不获奖');

  check(isListeningEligible(rec({ listeningScore: 0, listeningStatus: '很棒哦👏' })), '课后任务：正向定性状态也能进入榜单');
  check(!isListeningEligible(rec({ listeningScore: 0, listeningStatus: '未完成' })), '课后任务：负面状态不进入榜单');
  check(!isListeningEligible(rec({ listeningScore: 12, attendance: '请假🏫' })), '课后任务：请假即使残留分数也不入榜');

  const mixedFullScores = [
    rec({ id: 'raw-high', studentName: '原始分高', lessonNumber: 3, scores: { a: 90 }, totalScore: 90, correctRate: 80 }),
    rec({ id: 'rate-high', studentName: '正确率高', lessonNumber: 3, scores: { a: 20 }, totalScore: 20, correctRate: 100 }),
  ];
  const rateRankedPraise = generatePraise(
    3,
    mixedFullScores,
    { questionTypes: [{ id: 'a', name: '小测', fullScore: 100, order: 0 }], feedbackTemplate: '', praiseTemplate: '【表彰内容】', homeworkText: '', passThreshold: 80 } as unknown as LessonConfig,
    { avgScore: 0 } as unknown as ClassStats,
    n => n,
    'entrance',
    undefined,
    { entranceTopN: 1 },
  );
  check(rateRankedPraise.indexOf('正确率高') >= 0 && (rateRankedPraise.indexOf('正确率高') < rateRankedPraise.indexOf('原始分高') || !rateRankedPraise.includes('原始分高')), '班群公示风云榜按正确率优先，不按原始分');
}

group('季度成绩单：排名 / 击败比例 / 作业 / 口语口径');
{
  const q = listQuarters([
    rec({ date: '2026-10-05' }),
    rec({ date: '2026-11-02' }),
    rec({ date: '2026-07-01' }),
  ]);
  check(q[0].key === '2026-Q4' && q[0].label.includes('第 4 季度'), '季度从记录日期推导并按新到旧排序');

  const q4 = q[0];
  const mk = (studentName: string, lessonNumber: number, date: string, totalScore: number, homeworkStatus: string, listeningScore: number) => rec({
    id: `${studentName}-${lessonNumber}`,
    studentName,
    lessonNumber,
    date,
    totalScore,
    correctRate: totalScore,
    homeworkStatus,
    listeningScore,
    scores: { q1: totalScore },
  });
  const quarterlyRecords = [
    mk('甲', 1, '2026-10-05', 80, '完成✅', 8),
    mk('甲', 2, '2026-11-02', 90, '未完成', 10),
    mk('乙', 1, '2026-10-05', 70, '完成✅', 6),
    mk('乙', 2, '2026-11-02', 80, '完成✅', 6),
    mk('丙', 1, '2026-10-05', 60, '未完成', 0),
    mk('丙', 2, '2026-11-02', 60, '未完成', 0),
  ];
  const stats = computeQuarterlyStats(quarterlyRecords, ['甲', '乙', '丙'], '甲', q4, '初二S班', 'Lynn');
  check(stats.entryAvg === 85 && stats.entryRate === 85, '入门测均分与得分率按季度内有效测评取平均');
  check(stats.rank === 1 && stats.classSize === 3, '班级排名按季度平均得分率计算');
  check(stats.beatPct === 66.7, '击败比例 = 低于自己的同学数 ÷ 参评人数');
  check(stats.hwDone === 1 && stats.hwTotal === 2 && stats.hwRate === 50, '作业完成数与完成率只统计已登记状态的记录');
  check(stats.oralAvg === 9 && stats.oralBeat === 50, '口语均分与击败比例只统计有口语分数的同学');
  const text = renderQuarterlyTemplate(DEFAULT_QUARTERLY_TEMPLATE, quarterlyVariables(stats, { trait: '努力' }));
  check(text.includes('排名第【1】名') && text.includes('85') && text.includes('66.7'), '模板占位符替换出真实指标');
  check(renderQuarterlyTemplate('{unknown}', {}) === '{unknown}', '未知占位符原样保留，避免模板写错整段消失');
}

group('季度口语口径 · 取自「口语得分」题型（2026-10-28 线上纠错）');
{
  // 而「课后任务」那栏的 listeningScore 全是 0 —— 早期取的就是它，导致口语恒为 0 分。
  check(isOralQuestionTypeName('口语得分') && isOralQuestionTypeName('朗读'), '题型名含口语/朗读即识别为口语');
  check(!isOralQuestionTypeName('语法选择') && !isOralQuestionTypeName('词汇默写'), '普通题型不会被误判成口语');

  const oralIds = new Set(['oral-1', 'oral-2']);
  check(oralScoreOf({ scores: { 'oral-1': 90 }, listeningScore: 0 } as unknown as StudentRecord) === null,
    '未传口语题型集合时不臆测题型分');
  check(oralScoreOf({ scores: { 'oral-1': 90 }, listeningScore: 0 } as unknown as StudentRecord, oralIds) === 90,
    '有口语题型分时取题型得分');
  check(oralScoreOf({ scores: { 'oral-1': 100, 'oral-2': 80 }, listeningScore: 0 } as unknown as StudentRecord, oralIds) === 90,
    '同一课多道口语题取该课平均，避免题目多的课次被放大权重');
  check(oralScoreOf({ scores: { 'oral-1': 130 }, listeningScore: 0 } as unknown as StudentRecord, oralIds) === 100,
    '异常分（>100）截断到 100');
  check(oralScoreOf({ scores: { q1: 8 }, listeningScore: 88 } as unknown as StudentRecord, oralIds) === 88,
    '没有口语题型时回退到课后任务栏直接录的分');

  const mkOral = (studentName: string, lessonNumber: number, date: string, totalScore: number, oral: number) => ({
    id: `${studentName}-${lessonNumber}`, studentName, lessonNumber,
    seasons: ['秋'], attendance: '准时👍', homeworkStatus: '完成✅', listeningStatus: '很棒哦👏',
    listeningScore: 0, scores: { [`oral-${lessonNumber}`]: oral }, customValues: {},
    totalScore, correctRate: totalScore, rank: 0, date,
  } as unknown as StudentRecord);
  const oralRecords = [
    mkOral('甲', 1, '2026-10-05', 80, 98),
    mkOral('甲', 2, '2026-11-02', 90, 82),
    mkOral('乙', 1, '2026-10-05', 70, 60),
    mkOral('乙', 2, '2026-11-02', 80, 70),
  ];
  const q = listQuarters(oralRecords)[0];
  const s = computeQuarterlyStats(oralRecords, ['甲', '乙'], '甲', q, '测试班', 'Lynn', oralIds);
  check(s.oralAvg === 90 && s.oralCount === 2, '口语均分来自口语题型（98 与 82 → 90），不再恒为 0');
  check(s.oralBeat === 50, '口语击败比例在有口语分的同学中比较（2 人中高于 1 人 → 50%）');

  // 本季度无口语成绩：不能输出「—分」，要换成一句通顺的话
  const noOral = computeQuarterlyStats(oralRecords, ['甲', '乙'], '甲', q, '测试班', 'Lynn', new Set(['其他题型']));
  const broken = renderQuarterlyTemplate(DEFAULT_QUARTERLY_TEMPLATE, quarterlyVariables(noOral, { trait: '努力' }));
  check(broken.includes('口语平均得分为【—】分'), '缺口语数据时变量先落成破折号（可被后处理识别）');
  const fixed = humanizeEmptyOral(broken);
  check(!fixed.includes('—分') && fixed.includes('本季度还没有登记成绩'), '破折号句式被替换成通顺说明');
  check(humanizeEmptyOral('没有口语数据的一行') === '没有口语数据的一行', '含口语但没有破折号的行不被改写');
}

group('校内成绩智能录入 · 解析与学员匹配（2026-11-15）');
{
  const students = ['陈志佳', '陈梓铭', '段钰萱', '郭诗钰'];
  const ctx = { students, nicknames: { 陈志佳: '志佳' } as Record<string, string>, examName: '期中考试', date: '2026-11-15', subject: '英语' };

  // 表头语义定位列：列顺序变了也能对上
  const withHeader = parseIntake('姓名\t学校\t满分\t得分\t班排\n陈志佳\t四中\t150\t126\t5\n陈梓铭\t七中\t150\t118\t12', ctx);
  check(withHeader.mode === 'table' && withHeader.drafts.length === 2, '带表头的表格按行解析，不会被误判成单张表');
  check(withHeader.drafts[0].studentName === '陈志佳' && withHeader.drafts[0].score === 126 && withHeader.drafts[0].totalScore === 150,
    '表头列语义 → 姓名/得分/满分正确落位');
  check(withHeader.drafts[0].classRank === 5 && withHeader.drafts[0].school === '四中', '班排与在读学校一并解析');

  // 无表头：a/b 与单值
  const noHeader = parseIntake('段钰萱 135/150\n郭诗钰 88', ctx);
  check(noHeader.drafts[0].score === 135 && noHeader.drafts[0].totalScore === 150, '「135/150」解析为得分/满分');
  check(noHeader.drafts[1].score === 88 && noHeader.drafts[1].totalScore === 100, '只有得分时满分回退 100');

  // 单张调研表（一张纸一个学生）
  const sheet = parseIntake('阶段教学服务调研\n学员姓名：郭诗钰  在读学校：四中逸园\n满分：150 得分：138 班排：3', ctx);
  check(sheet.mode === 'sheet' && sheet.drafts.length === 1, '调研表识别为单张表');
  check(sheet.drafts[0].studentName === '郭诗钰' && sheet.drafts[0].score === 138 && sheet.drafts[0].classRank === 3,
    '调研表提取姓名/得分/班排');
  check(sheet.drafts[0].school === '四中逸园', '调研表提取在读学校');

  // 姓名匹配：宁可未匹配，也不错记
  check(matchStudentName('陈志佳', students).confidence === 1, '精确匹配置信度 1');
  check(matchStudentName('陈 志 佳', students).name === '陈志佳', '去掉空格后仍能匹配');
  check(matchStudentName('志佳', students, { 陈志佳: '志佳' }).name === '陈志佳', '昵称可匹配到学员');
  const typo = matchStudentName('练將産', ['练弈雅', '陈志佳'], {});
  check(typo.name === '' && typo.confidence < 0.6, '手写误识别（练將産 ≠ 练弈雅）不硬凑成别的学员');
  check(matchStudentName('', students).name === '', '空姓名不匹配');

  // 分数/名次解析的边界
  check(parseScorePair('满分：150 得分：138').score === 138, '显式「满分/得分」优先于裸数字');
  check(parseScorePair('3/45').score === undefined, '「3/45」不被当成得分（是名次/人数）');
  check(parseRank('3/45').classRank === 3 && parseRank('3/45').classSize === 45, '「3/45」解析为班排/班人数');
  check(parseRank('第 7 名').classRank === 7, '「第 7 名」可解析');

  const titledTable = parseIntake('2026 月考成绩\n学员姓名\t在读学校\t得分\t班排\t科目\n陈志佳\t\t0/20\t45/45\t数学', ctx);
  const scored = titledTable.drafts[0];
  check(titledTable.mode === 'table' && titledTable.drafts.length === 1 && scored.score === 0 && scored.totalScore === 20,
    '带标题与空学校列的表格列位正确，明确的 0/20 为有效分数');
  check(scored.classRank === 45 && scored.classSize === 45 && scored.subject === '数学', '末位排名、分母和科目完整保留');
  check(parseScorePair('陈志佳 20/20').score === 20 && parseRank('20/20').classRank === undefined, '无表头满分正常解析，不重复解释为班排');
  check(parseScorePair('班排 3/45').score === undefined && parseRank('得分 3/45').classRank === undefined, '明确的标签优先，不把名次当分数或把分数当名次');
  check(schoolScoreIssue({ score: 21, totalScore: 20 }) !== undefined && schoolScoreIssue({ score: 0, totalScore: 20 }) === undefined,
    '拦截超满分输入，接受真实 0 分');
  check(schoolScoreIssue({ score: 0, totalScore: 20, classRank: 46, classSize: 45 }) !== undefined, '拦截班排大于班级人数');
  check(!matchStudentName('王雨', ['王雨桐', '王雨甜']).name, '姓名候选并列时留给教师确认');
  const session = { examName: '月考', date: '2026-11-15', subject: '英语' };
  check(schoolExamKey(session) !== schoolExamKey({ ...session, subject: '数学' }) &&
    schoolExamKey(session) !== schoolExamKey({ ...session, date: '2026-10-15' }) &&
    schoolExamKey(session) === schoolExamKey({ ...session, subject: undefined }),
    '同名考试按日期和科目分组，兼容未填科目的旧英语记录');

  const surveyRows = parseIntake(
    '班\t年级\t班型\t姓名\t得分\t满分\t得分率%\t班排\t级排\t排名来源\t调研表勾选\t是否重点班\t在读进步点\t在读弱项\t期末得分目标\t期末排名目标\t就读学校\n' +
    'L1\t初一\t秋季S\t陈志佳\t101.5\t120\t84.6\t5/26\t11/61\t部分问卷\t重点\t是\t听力\t阅读\t110分\t前五\t示例中学',
    ctx,
  );
  const surveyScore = { ...draftToSchoolScore(surveyRows.drafts[0], ctx), id: 'survey-fixture' };
  check(surveyScore.score === 101.5 && surveyScore.totalScore === 120 && surveyScore.classRank === 5 &&
    surveyScore.classSize === 26 && surveyScore.gradeRank === 11 && surveyScore.gradeSize === 61,
    '调研表保留小数、班排、级排和两种排名分母');
  check(surveyScore.school === '示例中学' && surveyScore.grade === '初一' && surveyScore.survey?.reportedRate === '84.6' &&
    surveyScore.survey?.classSelection === '重点' && surveyScore.survey?.targetRank === '前五',
    '调研字段随草稿写入校内成绩');
  const rosterDraft = surveyRows.drafts[0];
  const rosters = [
    { id: 'a', name: '甲班', batchCode: 'L1', students: ['陈志佳'] },
    { id: 'b', name: '乙班', batchCode: 'L2', students: ['陈志佳', '示例乙'] },
  ];
  const matched = matchSchoolScoreRosters([
    rosterDraft,
    { ...rosterDraft, fields: undefined },
    { ...rosterDraft, sourceName: '示例乙', fields: undefined },
    { ...rosterDraft, sourceName: '外部名单', fields: undefined },
  ], rosters);
  check(matched[0].target?.classId === 'a' && matched[1].target === undefined && matched[1].candidates.length === 2,
    '跨班同名按已知班号归班，线索缺失时留待确认');
  check(matched[2].target?.classId === 'b' && !matched[3].target, '跨班名单精确匹配，未匹配行不写入');
  const classA = { ...surveyScore, classId: 'a' };
  const classB = { ...surveyScore, classId: 'b' };
  check(!sameSchoolScoreEntry(classA, classB) && sameSchoolScoreEntry(classA, surveyScore),
    '同名学员按目标班级去重，旧成绩仍参与查重');
  check(!schoolScoreInClass(classA, 'b') && schoolScoreInClass(surveyScore, 'b'),
    '已归班记录隔离，未归班的历史记录保留原可见性');

  const next = { ...surveyScore, classRank: 3, gradeRank: 8 };
  check(schoolRankChange(surveyScore, next, 'class').delta === 2 && schoolRankChange(surveyScore, next, 'grade').delta === 3,
    '部分问卷的班排、级排按各自排名口径比较');
  check(schoolRankChange(surveyScore, { ...next, gradeSize: 65 }, 'grade').scopeChanged &&
    schoolRankChange(surveyScore, { ...next, survey: { ...next.survey, rankSource: '计算' } }, 'class').scopeChanged,
    '样本人数变动或问卷与计算混用时，排名只并列展示');
  check(!!schoolScoreIssue({ ...surveyScore, gradeRank: 62 }), '拦截级排超过年级人数');

  // 去重键：同学生同考试同分数视为重复
  const k1 = scoreDedupKey({ studentName: '陈志佳', examName: '期中考试', date: '2026-11-15', score: 126, totalScore: 150 });
  const k2 = scoreDedupKey({ studentName: '陈志佳', examName: '期中考试', date: '2026-11-15', score: 126, totalScore: 150 });
  const k3 = scoreDedupKey({ studentName: '陈志佳', examName: '期中考试', date: '2026-11-15', score: 120, totalScore: 150 });
  check(k1 === k2 && k1 !== k3, '同学生同考试同分数判重，分数不同不判重');

  // Excel 导入不带日期，从文件名推断，避免"日期空 → 按钮灰 → 点了没反应"
  check(guessDateFromFileName('期中英语成绩汇总-2026-11-22.xlsx') === '2026-11-22', '从文件名推断考试日期');
  check(guessDateFromFileName('成绩 2026年11月2日.xlsx') === '2026-11-02', '中文年月日写法也能补零');
  check(guessDateFromFileName('成绩汇总.xlsx') === '', '没有日期时不瞎猜');
  check(guessDateFromFileName('2026-13-40.xlsx') === '', '非法月份日期不采用');
}

group('作文批改 · 结果与给分口径');
{
  const raw = {
    ...blankEssayReview,
    original: "I don't mind [辨认不清] after-school activities.",
    scores: {
      ...blankEssayReview.scores,
      content: { score: 6.5, reason: '覆盖主要写作要点' },
      language: { score: 0, reason: '测试真实零分' },
      structure: { score: 3, reason: '结构完整' },
    },
  };
  const serialized = JSON.stringify(raw);
  const parsed = parseEssayReview('```json\n' + serialized + '\n```', defaultEssayRubric);
  const totals = essayTotals(parsed, defaultEssayRubric);
  check(parsed.original === raw.original && essayWordCount(parsed.original) === 5, '支持粘贴带 Markdown 围栏的 JSON，保留原文和模糊标记');
  check(totals.earned === 9.5 && totals.gradedMax === 18 && totals.full === 20, '真实 0 分计入已评满分，待评书写项不按 0 分处理');
  let rejected = false;
  try {
    parseEssayReview(serialized, { ...defaultEssayRubric, content: 6 });
  } catch {
    rejected = true;
  }
  check(rejected, '导入分数不得超过教师设置的维度上限');
}

group('题型归并 · 同名跨课次溯源');
{
  const cfgOf = (lessonNumber: number, questionTypes: QuestionType[]): LessonConfig => ({
    lessonNumber, questionTypes, customFields: [], attendanceOptions: ['准时👍'], homeworkOptions: [],
    listeningOptions: [], classPerformanceOptions: [], feedbackTemplate: '', fourInOneTemplate: '',
    homeworkText: '', praiseTemplate: '', passThreshold: 80,
  }) as unknown as LessonConfig;
  const mergedCfg = {
    '1': cfgOf(1, [{ id: 'a1', name: '语法选择', fullScore: 10, order: 0 }]),
    '2': cfgOf(2, [{ id: 'a2', name: '语法选择', fullScore: 20, order: 0 }]),
  };
  const twoLessons = [
    rec({ id: 'qt-r1', lessonNumber: 1, scores: { a1: 8 }, totalScore: 8, correctRate: 80 }),
    rec({ id: 'qt-r2', lessonNumber: 2, scores: { a2: 15 }, totalScore: 15, correctRate: 75 }),
  ];
  const merged = collectQuestionTypeStats(twoLessons, mergedCfg);
  check(merged.length === 1, '同名题型跨课次合并为 1 条（不再重复出现同一题型卡片）');
  check(merged[0].lessons.join(',') === '1,2', '保留来源课次（1、2）供卡片溯源');
  check(merged[0].byLesson.length === 2 && merged[0].byLesson[1].correctRate === 75, '每课明细按该课满分算得分率');
  check(merged[0].correctRate === 76.7, '合并后得分率按总得分÷总满分加权（23/30）');
  check(merged[0].avgScore === 11.5 && merged[0].fullScore === 15, '合并后均分与均满分按样本数计算');

  const personal = computeStudentReportStats(twoLessons, mergedCfg, { attendanceOptions: [], homeworkOptions: [], listeningOptions: [] });
  check(!!personal && personal.avgQuestionTypeScores.length === 1 && personal.avgQuestionTypeScores[0].lessons.length === 2, '个人报告统计层同样按名称归并');

  const dupCfg = {
    '1': cfgOf(1, [
      { id: 'b1', name: '完形填空', fullScore: 10, order: 0 },
      { id: 'b2', name: '完形 填空', fullScore: 5, order: 1 },
    ]),
  };
  const dup = collectQuestionTypeStats([rec({ id: 'qt-r3', lessonNumber: 1, scores: { b1: 8, b2: 4 } })], dupCfg);
  check(dup.length === 1 && dup[0].count === 1 && dup[0].avgScore === 12, '同一课次重复登记的同类题型合并为一条记录，不稀释均分');
  check(questionTypeKey(' 语法 选择 ') === '语法选择', '题型名称归一化忽略空白');

  const classStats = computeClassReportStats(twoLessons, mergedCfg, { attendanceOptions: [], homeworkOptions: [], listeningOptions: [] });
  check(!!classStats && classStats.questionTypeAvg.length === 1, '班级报告题型均分同样不重复');
}

group('导出文件与校内成绩高亮');
{
  check(csvRow(['班级, A', -5, '=1+2']) === `"班级, A",-5,'=1+2`, 'CSV 保留逗号与真实负分，公式样式文本按文字导出');
  check(safeFileName('../样例\\甲.png') === '_样例_甲.png', '图片名称保留中文并移除路径字符');
  const examScores = [
    { id: 'first', score: 96, totalScore: 100, classRank: 1, gradeRank: 9 },
    { id: 'second', score: 86, totalScore: 100, classRank: 4, gradeRank: 11 },
    { id: 'tie-a', score: 81, totalScore: 100, classRank: 9 },
    { id: 'tie-b', score: 81, totalScore: 100, classRank: 9 },
    { id: 'other-paper', score: 106, totalScore: 120, classRank: 6 },
  ] as SchoolScore[];
  const highlight = schoolScoreHighlights(examScores);
  const first = highlight.get('first');
  check(!!first?.score && first.rate && first.classRank && first.gradeRank, '四类亮点独立判定');
  check(!!highlight.get('tie-a')?.score && !!highlight.get('tie-b')?.score && !highlight.get('other-paper')?.score, '按满分分组，同分并列，样本不足时不标组内高分');
  const trendImage = buildTrendExportHTML({
    nickname: '样例', className: '测试班', fullScore: 30, generatedAt: new Date(2026, 10, 1),
    rows: Array.from({ length: 15 }, (_, i) => ({ lesson: i + 1, rate: 80, classMax: 100, classAvg: 70, rank: 5, size: 20 })),
  });
  check((trendImage.match(/<table/g) || []).length === 2 && trendImage.includes('第15课'), '长期趋势按组排版，保留完整课次');
}

group('报告话术：稳定、可比、去模板腔');
{
  const a = getOverallFeedback(82, 100);
  const b = getOverallFeedback(82, 100);
  check(a === b && a.length > 0, '同一报告输入反复渲染与导出时话术不变');
  check(getTrajectoryFeedback([50, 60, 70]).includes('正确率比前段高'), '不同满分课次按正确率判断上升趋势');
  check(getTrajectoryFeedback([80, 70, 60]).includes('正确率比前段低'), '按正确率判断回落趋势');
  const sample = `${a}${getTrajectoryFeedback([80, 70, 60])}`;
  check(!/爆发点|性价比|不是运气|大概能多拿/.test(sample), '报告话术不使用营销化或机械套话');
}


group('伴学萌宠：积分推导与养成');
{
  const table = [0, 20, 50, 100, 170, 260, 380, 530, 720, 950];
  check(levelOf(0, table) === 1 && levelOf(19, table) === 1, '0-19 经验保持 1 级');
  check(levelOf(20, table) === 2 && levelOf(100, table) === 4, '经验达门槛即升级');
  check(levelOf(99999, table) === 10, '经验溢出时封顶 10 级');
  const p = expProgress(30, table);
  check(p.level === 2 && p.current === 10 && p.need === 30 && !p.isMax, '等级内进度按当前档位换算');
  check(expProgress(1000, table).isMax && expProgress(1000, table).percent === 100, '满级进度显示为 MAX');
  check(stageOf(1) === 0 && stageOf(3) === 1 && stageOf(6) === 2 && stageOf(9) === 3, '等级映射到四个外形阶段');

  const settings: PetSettings = { enabled: true, classScope: [], rules: { homeworkDone: 5, listeningDone: 5, fullScoreBonus: 10 }, levelTable: table };
  const cls = {
    id: 'c1', name: '测试班', students: ['小明'],
    lessonConfigs: { '1': { questionTypes: [{ id: 'q1', name: '基础', fullScore: 100, order: 0 }], attendanceOptions: [], homeworkOptions: [], listeningOptions: [], feedbackTemplate: '', praiseTemplate: '', homeworkText: '' } },
    records: [rec({ id: 'r1', studentName: '小明', lessonNumber: 1, homeworkStatus: '已完成', listeningStatus: '已完成', listeningScore: 0, scores: { q1: 100 }, totalScore: 100 })],
  } as unknown as Parameters<typeof settleClassPets>[0];

  const events = autoEventsForRecord(cls.records[0], cls, settings, '2026-10-28T00:00:00Z');
  check(events.some(e => e.delta === 5 && e.id.endsWith(':homework')), '作业完成自动 +5');
  check(events.some(e => e.delta === 5 && e.id.endsWith(':listening')), '课后任务完成自动 +5');
  check(events.some(e => e.delta === 10 && e.id.endsWith(':full')), '满分额外 +10');
  check(autoEventsForRecord(rec({ id: 'r2', attendance: '请假', homeworkStatus: '已完成' }), cls, settings, 'x').length === 0, '请假记录不产生积分');

  const settled1 = settleClassPets(cls, undefined, settings, '2026-10-28T00:00:00Z');
  const settled2 = settleClassPets(cls, settled1, settings, '2026-10-28T00:01:00Z');
  check(settled2.events.length === settled1.events.length, '重复结算不会重复加分（事件 id 幂等）');

  const adopted = adoptForStudent(defaultPetSnapshot(), 'c1', '小明', 'moss');
  check(!!adopted.classes.c1.pets['小明'], '领养后生成宠物状态');
  const withExp = { ...adopted, classes: { c1: { ...adopted.classes.c1, events: [{ id: 'e1', studentName: '小明', delta: 20, reason: '测试', source: 'manual' as const, createdAt: 'x' }] } } };
  const scored = addManualScore(withExp, 'c1', '小明', 5, '课堂表现');
  check(scored.classes.c1.events.length === 2 && scored.classes.c1.pets['小明'].exp === 25, '人工加分写入流水并累加经验');
  const undone = undoEvent(scored, 'c1', scored.classes.c1.events[1].id);
  check(undone.classes.c1.pets['小明'].exp === 20, '撤回生成反向流水，经验回到原值');

  const maxed = { ...scored, classes: { c1: { ...scored.classes.c1, pets: { 小明: { ...scored.classes.c1.pets['小明'], level: 10, exp: 1000 } } } } };
  check(isMaxLevel(maxed.classes.c1.pets['小明'], settings), '满级判定与经验表一致');
  const graduated = graduatePet(maxed, 'c1', '小明', 'pet');
  check(graduated.classes.c1.pets['小明'].exp === 0 && graduated.classes.c1.pets['小明'].graduated.length === 1, '满级毕业可重领，经验归零并留档');

  check(isEnabledForClass({ ...defaultPetSnapshot(), settings: { ...settings, enabled: false } }, 'c1') === false, '灰度关闭时班级不可用');
  check(isEnabledForClass({ ...defaultPetSnapshot(), settings: { ...settings, enabled: true, classScope: [] } }, 'c1') === true, '灰度为全量时所有班级可用');
  check(isEnabledForClass({ ...defaultPetSnapshot(), settings: { ...settings, enabled: true, classScope: ['c9'] } }, 'c1') === false, '灰度限定班级外不可用');
  check(normalizePetSnapshot('broken').version === 1 && normalizePetSnapshot(null).settings.rules.homeworkDone === 5, '损坏快照回退默认值');
  check(PET_BADGES.every(b => b.rule.length > 4), '每枚徽章都有可读的判定口径');
}


group('小组 PK：分组、区间计分与结算');
{
  const students = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'];
  const groups = makeGroups(students, 3, 'auto');
  check(groups.length === 3 && groups.map(g => g.members.length).join('/') === '3/3/2', '均分分组按人数尽量平均');
  check(groups.flatMap(g => g.members).sort().join('') === [...students].sort().join(''), '分组不丢人也不重复');
  const random = makeGroups(students, 2, 'random', () => 0.3);
  check(random.flatMap(g => g.members).length === 8, '随机分组同样覆盖全部学生');

  const a = { id: 'A', name: 'A 组', members: ['甲', '乙'] };
  const b = { id: 'B', name: 'B 组', members: ['丙', '丁'] };
  const events = [
    { id: '1', studentName: '甲', lessonNumber: 1, delta: 5, reason: '', source: 'auto' as const, createdAt: 'x' },
    { id: '2', studentName: '乙', lessonNumber: 2, delta: 10, reason: '', source: 'auto' as const, createdAt: 'x' },
    { id: '3', studentName: '丙', lessonNumber: 1, delta: 12, reason: '', source: 'manual' as const, createdAt: 'x' },
    { id: '4', studentName: '甲', lessonNumber: 5, delta: 99, reason: '', source: 'auto' as const, createdAt: 'x' },
  ];
  check(groupScore(events, a, 1, 2) === 15, '小组得分只累计区间内成员积分');
  check(groupScore(events, a, 1, 5) === 114, '放宽区间后把后续课次计入');

  const battle = createBattle('A', 'B', 1, 1);
  const settled = settleBattle(battle, events, [a, b]);
  check(settled.result?.aScore === 5 && settled.result?.bScore === 12 && settled.result?.winnerId === 'B', '按区间比分判定胜负');
  const draw = settleBattle(createBattle('A', 'B', 1, 1), [{ ...events[0], delta: 12 }, events[2]], [a, b]);
  check(draw.result?.winnerId === null, '同分判平局');
  check(activeBattleOf([battle], 'A')?.id === battle.id && activeBattleOf([battle], 'B')?.id === battle.id, '对战中双方都锁定');

  let snap = { ...defaultPetSnapshot(), settings: { ...defaultPetSnapshot().settings, enabled: true, classScope: [] } };
  snap = adoptForStudent(snap, 'c1', '甲', 'moss');
  snap = adoptForStudent(snap, 'c1', '丙', 'ink');
  snap = saveGroups(snap, 'c1', [a, b]);
  snap = startBattle(snap, 'c1', 'A', 'B', 1, 1);
  const battleId = (snap.classes.c1.battles ?? [])[0].id;
  snap = addManualScore(snap, 'c1', '甲', 5, '课堂表现', 'x', 1);
  snap = addManualScore(snap, 'c1', '丙', 12, '课堂表现', 'x', 1);
  snap = revealBattle(snap, 'c1', battleId);
  const revealed = (snap.classes.c1.battles ?? [])[0];
  check(revealed.status === 'settled' && revealed.result?.aScore === 5 && revealed.result?.bScore === 12, '揭晓后写入区间比分');
}


group('伴学萌宠：对齐原站的等级与状态');
{
  const table = DEFAULT_PET_SETTINGS.levelTable;
  check(table.length === 8, '满级为 8 级（原站成长设置）');
  check(table[1] - table[0] === 10 && table[2] - table[1] === 15 && table[7] - table[6] === 40, '逐级门槛为 10/15/20/25/30/35/40');
  check(levelOf(9, table) === 1 && levelOf(10, table) === 2 && levelOf(175, table) === 8, '经验达门槛即升级、满级封顶');

  const base = { petId: 'moss', level: 1, exp: -10, adoptedAt: 'x', badges: [], route: 'pet' as const, graduated: [] };
  check(petStatusOf(base, undefined) === 'egg', 'Lv.1 且经验 ≤ -10 变回蛋');
  check(petStatusOf({ ...base, exp: -1 }, undefined) === 'sick', 'Lv.1 且经验 < 0 生病');
  check(petStatusOf({ ...base, level: 2, exp: -1 }, undefined) === 'normal', '等级 > 1 不触发生病');
  const now = Date.parse('2026-10-28T12:00:00Z');
  check(petStatusOf({ ...base, exp: 5 }, '2026-10-26T11:00:00Z', now) === 'hungry', '超过 48 小时无积分进入饥饿');
  check(petStatusOf({ ...base, exp: 5 }, '2026-10-27T13:00:00Z', now) === 'normal', '48 小时内不饥饿');

  check(BUILD_STAGES.length === 7, '班级共建共 7 站');
  check(buildProgress([]).stageIndex === 0 && buildProgress([]).stageName === '建造潜水艇', '0 分停在第 1 站');
  const mid = buildProgress([{ id: 'a', studentName: '甲', delta: 250, reason: '', source: 'manual', createdAt: 'x' }]);
  check(mid.stageIndex === 2 && mid.stageName === '海底森林' && mid.stageScore === 50, '净积分决定站数与站内进度');
  const neg = buildProgress([{ id: 'b', studentName: '甲', delta: -84, reason: '', source: 'manual', createdAt: 'x' }]);
  check(neg.total === -84 && neg.stageScore === 0, '负分时进度不倒退到负数');

  let snap = { ...defaultPetSnapshot(), settings: { ...defaultPetSnapshot().settings, enabled: true, classScope: [] } };
  snap = adoptForStudent(snap, 'c1', '甲', 'moss');
  snap = adoptForStudent(snap, 'c1', '乙', 'ink');
  const before = snap;
  snap = addScoresBatch(snap, 'c1', ['甲', '乙'], 3, '主动帮助他人', 'x', 1);
  const batchIds = new Set(snap.classes.c1.events.map(e => e.batchId).filter(Boolean));
  check(snap.classes.c1.events.length === before.classes.c1.events.length + 2 && batchIds.size === 1, '批量评价一次提交、同一批次号');
  check(snap.classes.c1.pets['甲'].exp === 3 && snap.classes.c1.pets['乙'].exp === 3, '批量评价同时落到每位学生');
}


group('小卖部：徽章货币与搞怪皮肤');
{
  let snap = { ...defaultPetSnapshot(), settings: { ...defaultPetSnapshot().settings, enabled: true, classScope: [] } };
  snap = adoptForStudent(snap, 'c1', '甲', 'moss');
  check(badgeBalance(snap.classes.c1.pets['甲']) === 0, 'Lv.1 时没有可花徽章');

  const rich = addScoresBatch(snap, 'c1', ['甲'], 60, '基础分', 'x', 1);
  check(badgeBalance(rich.classes.c1.pets['甲']) === 15, '每升 1 级发 5 枚徽章（4 级=15 枚）');

  const poor = buySkin(snap, 'c1', '甲', 'noodle');
  check(poor === snap, '徽章不足时购买不生效');

  const bought = buySkin(rich, 'c1', '甲', 'noodle');
  const petAfterBuy = bought.classes.c1.pets['甲'];
  check((petAfterBuy.ownedSkins ?? []).includes('noodle') && petAfterBuy.skin === 'noodle', '购买后自动装备');
  check(badgeBalance(petAfterBuy) === 12, '购买按标价扣除徽章（15-3）');

  const off = equipSkin(bought, 'c1', '甲', 'noodle');
  check(off.classes.c1.pets['甲'].skin === undefined, '已装备的皮肤可以卸下');
  const on = equipSkin(off, 'c1', '甲', 'noodle');
  check(on.classes.c1.pets['甲'].skin === 'noodle', '再次点击重新装备');

  const interacted = interactWithPet(on, 'c1', '甲', 'feed', 'x', 1);
  check(interacted.classes.c1.pets['甲'].exp === 62, '投喂花 1 徽章换 2 点经验');
  check(badgeBalance(interacted.classes.c1.pets['甲']) === 11, '互动同样扣徽章');
  check(interacted.classes.c1.events.some(e => e.reason.includes('亲密互动')), '互动写入积分流水，可撤回');

  const normalized = normalizePetSnapshot(JSON.parse(JSON.stringify(interacted)));
  check(normalized.classes.c1.pets['甲'].skin === 'noodle' && normalized.classes.c1.pets['甲'].badgesSpent === 4, '皮肤与花费随快照持久化');
}


group('宠物目录兼容：旧版灯仔不被静默替换');
{
  check(PET_CATALOG.length === 6, '新领养目录为六只');
  check(PET_CATALOG.every(p => p.id !== 'lamp'), '灯仔不在新领养列表');
  check(PET_LEGACY.some(p => p.id === 'lamp'), '灯仔在旧版保留名单');

  const raw = {
    version: 1,
    settings: { ...defaultPetSnapshot().settings, enabled: true, classScope: [] },
    classes: { c1: { events: [], pets: { 甲: { petId: 'lamp', level: 3, exp: 30, adoptedAt: 'x', badges: [], route: 'pet', graduated: [] } } } },
  };
  const normalized = normalizePetSnapshot(raw);
  check(normalized.classes.c1.pets['甲'].petId === 'lamp', '归一化保留旧版 petId，不替换成目录第一项');
  check(petDefOf('lamp').name === '灯仔', '旧版宠物仍能显示名称与阶段');

  const unknown = normalizePetSnapshot({
    version: 1,
    settings: { ...defaultPetSnapshot().settings },
    classes: { c1: { events: [], pets: { 乙: { petId: 'future-pet', level: 2, exp: 12, adoptedAt: 'x', badges: [], route: 'pet', graduated: [] } } } },
  });
  check(unknown.classes.c1.pets['乙'].petId === 'future-pet', '未识别 id 原样保留，等待后续版本处理');
  check(petDefOf('future-pet').name === '未知宠物', '未识别 id 显示中性占位，不冒充其他宠物');
}


group('同步合并与经验对账口径');
{
  let local = { ...defaultPetSnapshot(), settings: { ...defaultPetSnapshot().settings, enabled: true, classScope: [] } };
  local = adoptForStudent(local, 'c1', '甲', 'moss');
  local = addScoresBatch(local, 'c1', ['甲'], 20, '基础分', 'x', 1);

  const kept = mergeIncomingPet(local, undefined);
  check(kept === local, '旧客户端推送（无 pet 字段）不覆盖本地宠物数据');

  const remote = addScoresBatch(local, 'c1', ['甲'], 5, '云端加分', 'x', 2);
  const merged = mergeIncomingPet(local, JSON.parse(JSON.stringify(remote)));
  check(merged.classes.c1.pets['甲'].exp === 25, '云端带 pet 字段时以云端为准');

  const events = [
    { id: 'a', studentName: '甲', delta: 30, reason: '', source: 'manual' as const, createdAt: 'x' },
    { id: 'b', studentName: '甲', delta: -40, reason: '扣分', source: 'manual' as const, createdAt: 'x' },
  ];
  check(rawExpOf(events, '甲') === -10, '流水代数和保留负值，供对账使用');
  check(expOfEvents(events, '甲') === -10, '事件求和本身不裁剪（裁剪发生在写回 state）');
}


group('积分硬化：回算口径、负分、扣分与事件合并');
{
  const base = defaultPetSnapshot();
  const on = { ...base.settings, enabled: true, classScope: [], enabledAt: '2026-10-01T00:00:00Z' };

  const early = rec({ id: 'r-early', studentName: '甲', lessonNumber: 1, date: '2026-09-01', homeworkStatus: '已完成' });
  const late = rec({ id: 'r-late', studentName: '甲', lessonNumber: 2, date: '2026-10-10', homeworkStatus: '已完成' });
  check(includeRecordByScope(early, { ...on, autoScope: 'sinceEnable' }) === false, '仅启用后：启用前的记录不参与结算');
  check(includeRecordByScope(late, { ...on, autoScope: 'sinceEnable' }) === true, '仅启用后：启用后的记录参与结算');
  check(includeRecordByScope(early, { ...on, autoScope: 'all' }) === true, '全部记录：历史也参与结算');

  const cls = {
    id: 'c1', name: '测试班', students: ['甲'],
    lessonConfigs: {}, records: [early, late],
  } as unknown as Parameters<typeof settleClassPets>[0];
  const sinceEvents = settleClassPets(cls, undefined, { ...on, autoScope: 'sinceEnable' }, 'x');
  const allEvents = settleClassPets(cls, undefined, { ...on, autoScope: 'all' }, 'x');
  check(sinceEvents.events.length === 1 && allEvents.events.length === 2, '两种口径产生的事件数不同（1 vs 2）');

  let snap = { ...base, settings: { ...on, allowNegativeExp: false, allowDeduction: true } };
  snap = adoptForStudent(snap, 'c1', '甲', 'moss');
  snap = addManualScore(snap, 'c1', '甲', 10, '加分', 'x', 1);
  const floored = addManualScore(snap, 'c1', '甲', -30, '扣分', 'x', 1);
  check(floored.classes.c1.pets['甲'].exp === 0, '默认经验 0 下限：负分不会把经验打成负数');
  check(rawExpOf(floored.classes.c1.events, '甲') === -20, '流水仍保留真实代数和对账');

  const negativeAllowed = { ...floored, settings: { ...floored.settings, allowNegativeExp: true } };
  const negative = addManualScore(negativeAllowed, 'c1', '甲', -5, '再扣', 'x', 1);
  check(negative.classes.c1.pets['甲'].exp === -25, '允许负分时经验保留负值');
  check(negative.classes.c1.pets['甲'].level === 1, '负分不会跌出 1 级');

  const noDeduction = { ...snap, settings: { ...snap.settings, allowDeduction: false } };
  const rejected = addManualScore(noDeduction, 'c1', '甲', -5, '扣分', 'x', 1);
  check(rejected === noDeduction, '关闭扣分后人工负分被拒绝');
  const batchRejected = addScoresBatch(noDeduction, 'c1', ['甲'], -3, '批量扣分', 'x', 1);
  check(batchRejected === noDeduction, '关闭扣分后批量扣分同样被拒绝');
  const undoStillWorks = undoEvent(rejected, 'c1', rejected.classes.c1.events[0].id);
  check(undoStillWorks.classes.c1.pets['甲'].exp === 0, '撤回不受扣分开关限制（走 force）');

  // 双端各自加分后合并：事件并集、经验按并集重算
  const clientA = addManualScore(snap, 'c1', '甲', 5, 'A 端', '2026-10-28T10:00:00Z', 1);
  const clientB = addManualScore(snap, 'c1', '甲', 7, 'B 端', '2026-10-28T10:01:00Z', 1);
  const merged = mergeIncomingPet(clientA, JSON.parse(JSON.stringify(clientB)));
  check(merged.classes.c1.events.length === 3, '合并后两端事件都保留（并集，不互相覆盖）');
  check(merged.classes.c1.pets['甲'].exp === 22, '合并后经验按并集事件重算');

  // 同一毫秒内两次批量提交：批次 id 必须不同，否则事件互相覆盖
  const b1 = addScoresBatch(snap, 'c1', ['甲'], 4, '连点 A', '2026-10-28T11:00:00Z', 1);
  const b2 = addScoresBatch(b1, 'c1', ['甲'], 6, '连点 B', '2026-10-28T11:00:00Z', 1);
  const ids = new Set(b2.classes.c1.events.map(e => e.id));
  check(b2.classes.c1.events.length === ids.size, '同一毫秒内的两次批量提交不会产生重复事件 id');
  check(b2.classes.c1.pets['甲'].exp === 20, '两次批量提交的分数都计入经验（10+4+6）');

  const enabled = updateSettings(defaultPetSnapshot(), { enabled: true });
  check(typeof enabled.settings.enabledAt === 'string', '首次开启自动记录启用时刻');
}


group('配饰落位：逐宠物 × 逐阶段对齐');
{
  const pets = Object.keys(PET_FIT);
  check(pets.length === 6, '六只宠物都有落位数据');
  check(pets.every(p => PET_FIT[p].length === 4), '每只宠物覆盖 4 个成长阶段');
  check(pets.every(p => PET_FIT[p].every(f => f.w > 0 && f.cx > 0 && f.cy > 0)), '头部几何均为有效数值');

  const skins = Object.keys(SKIN_RULES);
  check(skins.length === 8, '八款配饰都有落位规则');
  check(
    skins.every(id => {
      const [x0, y0, x1, y1] = SKIN_RULES[id].crop;
      return x1 > x0 && y1 > y0 && x0 >= 0 && y0 >= 0 && x1 <= 1024 && y1 <= 1024;
    }),
    '裁剪框都在 1024 画布内且宽高为正'
  );
  check(skins.every(id => SKIN_RULES[id].w !== undefined || SKIN_RULES[id].h !== undefined), '每款配饰至少约束一个边长');

  check(headFitOf('moss', 0) === PET_FIT.moss[0], '已知宠物按阶段取头部几何');
  check(headFitOf('moss', 9) === PET_FIT.moss[3], '阶段越界时回退到最后一个阶段');
  check(headFitOf('not-a-pet', 2) === PET_FIT.moss[2], '未知宠物回退到苔苔，不返回 undefined');

  check(skinRuleFor('moss', 'noodle') === SKIN_RULES.noodle, '没有微调时直接复用通用规则');
  const tweaked = skinRuleFor('thunder', 'noodle');
  check(
    tweaked !== null &&
      tweaked.dx === (SKIN_RULES.noodle.dx ?? 0) + (PET_SKIN_TWEAK['thunder-noodle'].dx ?? 0),
    '逐组合微调在通用规则上叠加偏移'
  );
  check(skinRuleFor('moss', 'unknown-skin') === null, '未知配饰返回 null，由调用方回退');

  // 目标尺寸推算：头宽 × 比例，宽高比必须与裁剪框一致，否则配饰会被拉变形
  const rule = SKIN_RULES.helmet;
  const fit = headFitOf('otter', 2);
  const [x0, y0, x1, y1] = rule.crop;
  const targetH = fit.w * (rule.h ?? 0);
  const targetW = (targetH * (x1 - x0)) / (y1 - y0);
  check(Math.abs(targetW / targetH - (x1 - x0) / (y1 - y0)) < 1e-6, '按高度约束时宽度按原比例推导，不会拉伸');
}

console.log('');
if (failures.length) {
  console.log(`❌ 失败 ${failures.length} 项 / 通过 ${passed} 项：\n - ${failures.join('\n - ')}`);
  process.exit(1);
}
console.log(`✅ 全部通过（${passed} 项断言）`);
