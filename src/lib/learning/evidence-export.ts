import type { Project } from '../project';
import {
  ANALYSIS_SKILLS,
  NEO_VERIFICATION_PLAN,
  skillMarkdown,
  verificationMarkdown,
} from './skills';
import { reviewBoard } from './review';
/** Statically reproducible per-project methods and CAD findings. Physical
 * measurement rows are exported explicitly from the local learning dataset. */
export function learningFiles(p: Project): Record<string, string> {
  const finding = reviewBoard(p),
    skills =
      p.kind === 'neo'
        ? ANALYSIS_SKILLS
        : ANALYSIS_SKILLS.filter((s) => finding.some((f) => f.skill === s.id));
  const files: Record<string, string> = {
    'verification/board-analysis.json': JSON.stringify(
      { project: p.id, title: p.title, findings: finding },
      null,
      2,
    ),
  };
  for (const skill of skills)
    files['verification/skills/' + skill.id + '/SKILL.md'] = skillMarkdown(skill);
  if (p.kind === 'neo') {
    files['verification/neo-test-plan.md'] = verificationMarkdown();
    files['verification/neo-test-plan.json'] = JSON.stringify(NEO_VERIFICATION_PLAN, null, 2);
  }
  return files;
}
