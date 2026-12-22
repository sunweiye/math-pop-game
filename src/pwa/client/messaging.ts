const REQUEST_TIMEOUT_MS = 7000;
const REPAIR_IDLE_TIMEOUT_MS = 60000;
// Bound renewals even if a worker reports an implausibly large manifest.
const MAX_REPAIR_RESOURCES = 256;

type WorkerOperation = 'CACHE_STATUS' | 'PREPARE_OFFLINE' | 'APPLY_UPDATE';

/** Operation-specific fields are untrusted until the caller checks them. */
interface WorkerReply {
  /** Message operation matched against the pending request before resolving it. */
  type: string;
  /** Build identity used to match the page or acknowledge an update. */
  buildId?: unknown;
  /** Cache readiness must be the boolean true for the current build. */
  ready?: unknown;
  /** A truthy result acknowledges the update request, not activation. */
  ok?: unknown;
  /** The other-tab reason identifies an update blocked by another window. */
  reason?: unknown;
}

/** Check the operation on the request's dedicated reply port. */
function isWorkerReply(value: unknown, expectedType: string): value is WorkerReply {
  return (
    value !== null && typeof value === 'object' && 'type' in value && value.type === expectedType
  );
}

/** A completed resource may extend the repair deadline but cannot prove readiness. */
interface RepairProgress {
  /** Number of manifest entries checked, including unsuccessful repairs. */
  completed: number;
  /** Number of entries in this worker's manifest. */
  total: number;
}

function isRepairProgress(value: unknown): value is RepairProgress {
  if (
    !isWorkerReply(value, 'PREPARE_OFFLINE_PROGRESS') ||
    !('completed' in value) ||
    !('total' in value)
  ) {
    return false;
  }
  const { completed, total } = value;
  return (
    typeof completed === 'number' &&
    Number.isSafeInteger(completed) &&
    completed > 0 &&
    typeof total === 'number' &&
    Number.isSafeInteger(total) &&
    completed <= total &&
    total <= MAX_REPAIR_RESOURCES
  );
}

/** Request channels belonging to one mounted PWA host. */
interface WorkerMessaging {
  /** Send a request and wait for a reply matching the operation. */
  message(worker: ServiceWorker, type: WorkerOperation): Promise<WorkerReply>;
  /** Reject pending requests and release their ports and timers on unmount. */
  cancelAll(): void;
}

/** Keep cancellation local to this host, even if another host is mounted. */
export function createWorkerMessaging(): WorkerMessaging {
  const requests = new Set<() => void>();

  /**
   * Send one operation on a dedicated reply channel.
   *
   * @param worker - Active worker for cache checks or waiting worker for activation.
   * @param type - Operation echoed by the worker to identify the response.
   * @returns A matching envelope. The promise rejects on send failure, message error,
   * cancellation or timeout. Repairs get a fresh idle deadline for each advance.
   */
  function message(worker: ServiceWorker, type: WorkerOperation): Promise<WorkerReply> {
    return new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      const isRepair = type === 'PREPARE_OFFLINE';
      let completed = 0;
      let total: number | undefined;
      /** Release both ports, the timeout and the pending cancellation handle. */
      function finish() {
        clearTimeout(timer);
        channel.port1.onmessage = null;
        channel.port1.onmessageerror = null;
        channel.port1.close();
        channel.port2.close();
        requests.delete(cancel);
      }
      /** Use the same rejection path for timeout, message errors and teardown. */
      function cancel() {
        finish();
        reject(new Error('Worker request did not finish'));
      }
      let timer = setTimeout(cancel, isRepair ? REPAIR_IDLE_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
      requests.add(cancel);
      channel.port1.onmessage = (event: MessageEvent<unknown>) => {
        if (isRepair && isRepairProgress(event.data)) {
          // Repeated or inconsistent reports cannot keep a stalled request alive.
          if (
            event.data.completed > completed &&
            (total === undefined || total === event.data.total)
          ) {
            completed = event.data.completed;
            total = event.data.total;
            clearTimeout(timer);
            timer = setTimeout(cancel, REPAIR_IDLE_TIMEOUT_MS);
          }
          return;
        }
        if (!isWorkerReply(event.data, type)) {
          return;
        }
        finish();
        resolve(event.data);
      };
      channel.port1.onmessageerror = cancel;
      try {
        worker.postMessage(isRepair ? { type, progress: true } : { type }, [channel.port2]);
      } catch {
        cancel();
      }
    });
  }

  function cancelAll(): void {
    for (const cancel of requests) {
      cancel();
    }
  }

  return { message, cancelAll };
}
