import type { NewsSubject } from './types';

const conditionalSubjects = ['education', 'transport', 'energy', 'tech'] as const;
export function isNewsSubject(value: string | null): value is NewsSubject {
  return value === 'safety' || value === 'banking' || value === 'health' || needsFrequencyCheck(value);
}

export function needsFrequencyCheck(topic: string | null): topic is typeof conditionalSubjects[number] {
  return conditionalSubjects.some(key => key === topic);
}
