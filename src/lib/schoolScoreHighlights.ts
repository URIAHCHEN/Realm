import { schoolRank, schoolScoreIssue } from '@/lib/scoreIntake';
import type { SchoolScore } from '@/types';

export const SCORE_RATE_HIGHLIGHT = 90;
export const CLASS_RANK_HIGHLIGHT = 3;
export const GRADE_RANK_HIGHLIGHT = 10;

export function schoolScoreHighlights(scores: SchoolScore[]) {
  const byFullScore = new Map<number, number[]>();
  for (const score of scores) {
    if (schoolScoreIssue({ score: score.score, totalScore: score.totalScore })) continue;
    const group = byFullScore.get(score.totalScore) ?? [];
    group.push(score.score);
    byFullScore.set(score.totalScore, group);
  }
  const cutoffs = new Map([...byFullScore].flatMap(([full, marks]) =>
    marks.length >= 3 ? [[full, marks.sort((a, b) => b - a)[2]] as const] : [],
  ));
  return new Map(scores.map(score => {
    const valid = !schoolScoreIssue({ score: score.score, totalScore: score.totalScore });
    return [score.id, {
      score: valid && score.score >= (cutoffs.get(score.totalScore) ?? Infinity),
      rate: valid && Math.round(score.score / score.totalScore * 1000) / 10 >= SCORE_RATE_HIGHLIGHT,
      classRank: (schoolRank(score, 'class')?.rank ?? Infinity) <= CLASS_RANK_HIGHLIGHT,
      gradeRank: (schoolRank(score, 'grade')?.rank ?? Infinity) <= GRADE_RANK_HIGHLIGHT,
    }] as const;
  }));
}
