// One "Please wait" box for the whole app.
// Every slow call registers a job here. While any job runs, a full-window cover blocks clicks and keys.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

interface Job {
  id: number;
  text: string;
  onCancel?: () => void;
}

let jobs: Job[] = [];
let nextId = 1;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/**
 * Runs fn and shows the wait box while it runs. fn can change the text with setText.
 * Jobs can nest: the box shows the first job's text, and the newest job's text below it.
 */
export async function withWait<T>(
  text: string,
  fn: (setText: (t: string) => void) => Promise<T>,
  onCancel?: () => void,
): Promise<T> {
  let job: Job = { id: nextId++, text, onCancel };
  jobs = [...jobs, job];
  emit();
  const setText = (t: string) => {
    const changed: Job = { ...job, text: t };
    jobs = jobs.map((j) => (j === job ? changed : j));
    job = changed;
    emit();
  };
  try {
    return await fn(setText);
  } finally {
    jobs = jobs.filter((j) => j !== job);
    emit();
  }
}

const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
};

export function WaitOverlay() {
  const list = useSyncExternalStore(subscribe, () => jobs);
  const active = list.length > 0;
  const first = list[0];
  const job = list[list.length - 1];
  // Keep the last texts for the short time the box stays after the work ends.
  const last = useRef<{ main: Job; detail?: string } | undefined>(undefined);
  if (first && job)
    last.current = {
      main: first,
      detail: job !== first && job.text !== first.text ? job.text : undefined,
    };

  // Show the box only after a short time, so very fast calls do not flash.
  // Hide it a short time after the work ends, so the box does not flicker between steps.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(active), active ? 250 : 150);
    return () => clearTimeout(t);
  }, [active]);

  // Block the keyboard while work runs. Escape cancels a job that can be cancelled.
  useEffect(() => {
    if (!active) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") jobs[jobs.length - 1]?.onCancel?.();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active]);

  if (!active && !shown) return null;
  const view = last.current;
  const cancel = job?.onCancel ?? first?.onCancel;
  return (
    <div
      className={shown ? "wait-cover on" : "wait-cover"}
      role="alertdialog"
      aria-busy="true"
      aria-label="Please wait"
    >
      {shown && view && (
        <div className="wait-box">
          <div className="spinner" />
          <div>
            <b>Please wait</b>
            <div>{view.main.text}</div>
            {view.detail && <div className="muted small">{view.detail}</div>}
          </div>
          {cancel && <button onClick={cancel}>Cancel</button>}
        </div>
      )}
    </div>
  );
}
