'use client';

import { useEffect, useState } from 'react';
import { logger } from '@/lib/logger';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

type Course = {
  id: string;
  title: string;
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  duration: string;
  recommended: boolean;
  matchScore: number;
  prerequisites: string[];
  skills: string[];
};

type LearningPath = {
  id: string;
  name: string;
  description: string;
  courses: Course[];
  totalDuration: string;
  matchScore: number;
  /** Real completion share (0–100) from lesson progress; null when unknown. */
  progressPercentage: number | null;
  completedLessons: number | null;
  totalLessons: number | null;
};

function calculateMatchScore(path: any, skills: any[]) {
  if (!skills?.length) return 0;
  const pathSkills: string[] = path.skills ?? path.required_skills ?? [];
  if (!pathSkills.length) return 0;
  const userSkills = new Set(
    skills.map((skill: any) => skill.skill_name ?? skill.skill_id ?? skill.id ?? skill),
  );
  return Math.round(
    (pathSkills.filter((skill) => userSkills.has(skill)).length / pathSkills.length) * 100,
  );
}

export function AdaptiveLearningPath() {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [learningPaths, setLearningPaths] = useState<LearningPath[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    async function loadPaths() {
      try {
        const response = await fetch('/api/learning-paths', { cache: 'no-store' });
        if (!response.ok) throw new Error('Unable to load learning paths');
        const { paths, skills } = await response.json();

        setLearningPaths(
          (paths ?? []).map((path: any) => ({
            id: path.id,
            name: path.name,
            description: path.description || '',
            totalDuration: path.total_duration || 'Duration varies',
            matchScore: calculateMatchScore(path, skills || []),
            progressPercentage:
              typeof path.progress_percentage === 'number' ? path.progress_percentage : null,
            completedLessons:
              typeof path.completed_lessons === 'number' ? path.completed_lessons : null,
            totalLessons: typeof path.total_lessons === 'number' ? path.total_lessons : null,
            courses: (path.programs || []).map((entry: any) => ({
              id: entry.program_id,
              title: entry.name || 'Program',
              difficulty: path.difficulty || 'intermediate',
              duration: entry.duration_weeks ? `${entry.duration_weeks} weeks` : 'Schedule varies',
              recommended: true,
              matchScore: calculateMatchScore(path, skills || []),
              prerequisites: [],
              skills: Array.isArray(path.skills) ? path.skills : [],
            })),
          })),
        );
      } catch (error) {
        logger.error('Error loading adaptive paths', error);
        setLoadError(true);
        setLearningPaths([]);
      } finally {
        setLoading(false);
      }
    }

    void loadPaths();
  }, []);

  async function enrollInPath(pathId: string) {
    const response = await fetch('/api/learning-paths', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path_id: pathId }),
    });
    if (!response.ok) {
      logger.error('Unable to start learning path', { status: response.status });
      return;
    }

    setSelectedPath(pathId);
  }

  if (loading) {
    return <div className="p-8 text-center text-slate-600">Loading learning paths…</div>;
  }

  if (loadError) {
    return (
      <Card className="p-6">
        <h2 className="text-xl font-bold text-slate-950">
          Learning paths are temporarily unavailable
        </h2>
        <p className="mt-2 text-slate-700">
          Your course access is not affected. Personalized recommendations will return when the
          learning-path service is available.
        </p>
      </Card>
    );
  }

  if (learningPaths.length === 0) {
    return (
      <Card className="p-6">
        <h2 className="text-xl font-bold text-slate-950">No personalized path is ready yet</h2>
        <p className="mt-2 text-slate-700">
          Recommendations will appear here after an active learning path has been configured from
          real program and skill data.
        </p>
      </Card>
    );
  }

  const selected = learningPaths.find((path) => path.id === selectedPath) ?? null;

  return (
    <section className="bg-white" aria-labelledby="adaptive-paths-heading">
      <div className="mb-6">
        <h2 id="adaptive-paths-heading" className="text-2xl font-bold text-slate-950">
          Personalized learning paths
        </h2>
        <p className="mt-2 text-slate-700">
          Recommendations are based on configured training paths and the skills recorded in your
          learner profile.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {learningPaths.map((path) => (
          <Card
            key={path.id}
            className={`p-6 ${selectedPath === path.id ? 'ring-2 ring-brand-orange-500' : ''}`}
          >
            <div className="flex justify-between gap-4">
              <div>
                <h3 className="text-2xl font-bold">{path.name}</h3>
                <p className="mt-2 text-slate-700">{path.description}</p>
              </div>
              <div className="text-right">
                <p className="text-2xl font-bold text-brand-orange-600">{path.matchScore}%</p>
                <p className="text-xs text-slate-600">Skill match</p>
              </div>
            </div>

            <p className="mt-4 text-sm text-slate-600">
              {path.courses.length} courses · {path.totalDuration}
            </p>

            {path.progressPercentage !== null && path.totalLessons ? (
              <div className="mt-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-slate-900">Your progress</span>
                  <span className="text-slate-600">
                    {path.completedLessons} of {path.totalLessons} lessons ·{' '}
                    {path.progressPercentage}%
                  </span>
                </div>
                <div
                  className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"
                  role="progressbar"
                  aria-valuenow={Math.round(path.progressPercentage)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`Progress in ${path.name}`}
                >
                  <div
                    className="h-full rounded-full bg-brand-orange-500"
                    style={{ width: `${Math.min(100, Math.max(0, path.progressPercentage))}%` }}
                  />
                </div>
              </div>
            ) : null}

            <div className="mt-4 space-y-2">
              {path.courses.slice(0, 3).map((course) => (
                <div
                  key={course.id}
                  className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm"
                >
                  <span className="font-medium text-slate-900">{course.title}</span>
                  <span className="text-slate-600">{course.difficulty}</span>
                </div>
              ))}
            </div>

            <Button className="mt-4 w-full" onClick={() => setSelectedPath(path.id)}>
              {selectedPath === path.id ? 'Selected' : 'Review Path'}
            </Button>
          </Card>
        ))}
      </div>

      {selected ? (
        <Card className="mt-8 p-6">
          <h2 className="text-2xl font-bold">Course sequence: {selected.name}</h2>
          <div className="mt-6 space-y-4">
            {selected.courses.map((course, index) => (
              <div key={course.id} className="rounded-xl bg-slate-50 p-4">
                <div className="flex justify-between gap-4">
                  <div>
                    <p className="text-xs font-bold uppercase text-brand-blue-700">
                      Step {index + 1}
                    </p>
                    <h3 className="text-lg font-bold">{course.title}</h3>
                    <p className="text-sm text-slate-600">{course.duration}</p>
                  </div>
                  {course.matchScore > 0 ? (
                    <p className="font-bold text-brand-orange-600">{course.matchScore}% match</p>
                  ) : null}
                </div>
                {course.prerequisites.length ? (
                  <p className="mt-3 text-xs text-slate-600">
                    Prerequisites: {course.prerequisites.join(', ')}
                  </p>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  {course.skills.map((skill) => (
                    <span
                      key={skill}
                      className="rounded-full bg-orange-100 px-2 py-1 text-xs text-orange-800"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <Button className="mt-6 w-full" onClick={() => void enrollInPath(selected.id)}>
            Start Learning Path
          </Button>
        </Card>
      ) : null}
    </section>
  );
}

export default AdaptiveLearningPath;
