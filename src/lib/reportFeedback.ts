import { practiceForQuestion } from '@/lib/feedbackPhrases';

const practiceVariants: { pattern: RegExp; lines: string[] }[] = [
  { pattern: /默写|词汇|拼写|单词/, lines: ['遮住英文默写错词，隔一天复测同一组。', '按词根或易错字母分组，写完逐词核对拼写。'] },
  { pattern: /完形|七选五|语篇|填词/, lines: ['把错空前后两句连起来读，圈出支持答案的词。', '对照上下文核对词义和搭配，再做一道相同考法的题。'] },
  { pattern: /阅读|信息匹配/, lines: ['标出原文依据，再比较选项有没有改动范围或条件。', '回原文找到对应句，并用一句话说明它和选项的关系。'] },
  { pattern: /完成句子|连词|句子|翻译/, lines: ['先写出句子主干，再核对词序、时态和标点。', '把漏掉的提示信息补齐，通读整句后做一道变式题。'] },
  { pattern: /语法|选择|单选/, lines: ['圈出决定答案的线索，再解释原选项错在哪里。', '给错题标出考点和判断依据，隔天重做一题。'] },
  { pattern: /作文|写作|书面表达/, lines: ['选一段补上具体事例，读一遍检查前后句是否连贯。', '先补齐题目要求的内容，再逐句核对主语和动词。'] },
  { pattern: /口语|听力|朗读|演讲/, lines: ['截取一小段重听，标出关键词，再跟读一遍。', '重录一两句，回听时只调整标过的停顿或重音。'] },
];

export function getRandomFeedback(lines: string[], seed = ''): string {
  if (!lines.length) return '';
  let hash = 2166136261;
  for (const c of seed || lines.join('|')) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return lines[(hash >>> 0) % lines.length];
}

export function focusedPractice(question: string, seed = ''): string {
  const choices = practiceVariants.find(item => item.pattern.test(question))?.lines;
  return choices ? getRandomFeedback(choices, `${question}|${seed}`) : practiceForQuestion(question);
}

export function getQuestionTypeFeedback(question: string, score: number, fullScore: number): string {
  if (!(fullScore > 0)) return '';
  if (score >= fullScore) return '换一道同类题，口头说出判断依据。';
  return focusedPractice(question, `${score}/${fullScore}`);
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

export function getOverallFeedback(totalScore: number, fullScore: number): string {
  return fullScore > 0 ? `这阶段的小测平均得分率为 ${round1(totalScore / fullScore * 100)}%。` : '';
}

export function getAttendanceFeedback(rate: number): string {
  return rate >= .85 ? '' : '把缺席课次的笔记补齐，再做该课基础例题。';
}

export function getHomeworkFeedback(excellentRate: number): string {
  if (excellentRate >= .8) return '从已完成练习里挑一道错题，隔天复做。';
  return '检查最近一份练习，补齐未交内容并标出订正题。';
}

export function getListeningFeedback(avgScore: number): string {
  if (avgScore >= 85) return '复听时记录关键词所在的句子。';
  return '复听一小段，先记关键词，再对照题目核对。';
}

export function getTrajectoryFeedback(rates: number[]): string {
  const valid = rates.filter(Number.isFinite);
  if (valid.length < 3) return '';
  const split = Math.floor(valid.length / 2);
  const diff = round1(average(valid.slice(split)) - average(valid.slice(0, split)));
  if (Math.abs(diff) < 5) return '';
  return `后段小测平均正确率比前段${diff > 0 ? '高' : '低'} ${Math.abs(diff)} 个百分点。`;
}
