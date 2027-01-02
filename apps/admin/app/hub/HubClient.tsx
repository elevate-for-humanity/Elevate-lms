'use client';

import { useState } from 'react';
import CohortView from '@/components/hub/CohortView';
import CredentialsView from '@/components/hub/CredentialsView';
import EnrollmentState from '@/components/hub/EnrollmentState';
import ProgressCompliance from '@/components/hub/ProgressCompliance';
import AutomationFeed from '@/components/hub/AutomationFeed';

export interface HubLearnerOption {
  id: string;
  label: string;
}

type HubTab = 'learner' | 'cohorts' | 'automation';

const TABS: { id: HubTab; label: string }[] = [
  { id: 'learner', label: 'Learner' },
  { id: 'cohorts', label: 'Cohorts' },
  { id: 'automation', label: 'Automation' },
];

/**
 * Learner Hub shell: mounts the components/hub set as one staff surface.
 * The per-learner panels take the picked learner's userId (their designed
 * prop); cohorts and the automation feed are platform-wide staff views.
 */
export default function HubClient({ learners }: { learners: HubLearnerOption[] }) {
  const [tab, setTab] = useState<HubTab>('learner');
  const [learnerId, setLearnerId] = useState<string>(learners[0]?.id ?? '');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg border border-slate-200 bg-white p-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-md px-4 py-2 text-sm font-medium transition ${
                tab === t.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'learner' &&
          (learners.length > 0 ? (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Learner
              <select
                value={learnerId}
                onChange={(e) => setLearnerId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-400"
              >
                {learners.map((learner) => (
                  <option key={learner.id} value={learner.id}>
                    {learner.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="text-sm text-slate-500">No learners with enrollments yet.</p>
          ))}
      </div>

      {tab === 'learner' && learnerId && (
        <div className="space-y-6">
          <EnrollmentState userId={learnerId} />
          <ProgressCompliance userId={learnerId} />
          <CredentialsView userId={learnerId} />
        </div>
      )}

      {tab === 'cohorts' && <CohortView />}

      {tab === 'automation' && <AutomationFeed />}
    </div>
  );
}
