import { createRoot } from "solid-js";
import { createStore } from "solid-js/store";
import { DM } from "../api/manager/api";
import type { Job } from "../bindings";

export const createDownloadsStore = () => {
  const [state, setState] = createStore<{ jobs: Job[] }>({ jobs: DM.getAll() });

  // Preserve the row identity while notifying subscribers of each new status.
  const updateJob = (job: Job) => {
    const index = state.jobs.findIndex(existing => existing.id === job.id);
    setState("jobs", index < 0 ? state.jobs.length : index, job);
  };

  const unsubscribes = [
    DM.onUpdated(updateJob),
    DM.onCompleted(updateJob),
    DM.onRemoved(id => setState("jobs", jobs => jobs.filter(job => job.id !== id))),
  ];

  return {
    dispose: () => {
      unsubscribes.forEach((fn) => fn());
      setState("jobs", []);
    },
    getJob: (id: string) => state.jobs.find(job => job.id === id),
    jobs: () => state.jobs,
  };
};

export const DownloadsStore = createRoot(createDownloadsStore);

