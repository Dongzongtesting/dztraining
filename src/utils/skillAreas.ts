export interface SkillArea {
  id: string;
  nameZh: string;
  nameEn: string;
}

export const DEFAULT_SKILL_AREAS: SkillArea[] = [
  { id: 'communication', nameZh: '沟通表达', nameEn: 'Communication' },
  { id: 'leadership', nameZh: '领导力', nameEn: 'Leadership' },
  { id: 'management', nameZh: '管理能力', nameEn: 'Management' },
  { id: 'teaching', nameZh: '教学专业', nameEn: 'Teaching Practice' },
  { id: 'technology', nameZh: '数码科技', nameEn: 'Digital Technology' },
  { id: 'compliance', nameZh: '合规与政策', nameEn: 'Compliance & Policy' }
];

export function getSkillAreas(): SkillArea[] {
  const stored = localStorage.getItem('dz_skill_areas');
  if (!stored) {
    localStorage.setItem('dz_skill_areas', JSON.stringify(DEFAULT_SKILL_AREAS));
    return DEFAULT_SKILL_AREAS;
  }
  try {
    return JSON.parse(stored);
  } catch (e) {
    return DEFAULT_SKILL_AREAS;
  }
}

export function saveSkillAreas(skillAreas: SkillArea[]) {
  localStorage.setItem('dz_skill_areas', JSON.stringify(skillAreas));
}

export function getSkillAreaLabel(id: string | undefined, lang: 'zh' | 'en'): string {
  if (!id) return lang === 'zh' ? '未指定技能领域' : 'Unspecified Area';
  const match = getSkillAreas().find(area => area.id.toLowerCase() === id.toLowerCase());
  if (match) {
    return lang === 'zh' ? match.nameZh : match.nameEn;
  }
  return id.charAt(0).toUpperCase() + id.slice(1);
}
