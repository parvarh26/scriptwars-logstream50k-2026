export const LOG_LEVELS = ['INFO', 'WARN', 'ERROR', 'DEBUG'];

const SERVICES = [
  'api-gateway',
  'auth-service',
  'worker-queue',
  'edge-cache',
  'billing-core',
  'stream-ingest',
];

const MESSAGES = {
  INFO: [
    'GET /v1/healthcheck 200 OK (4ms)',
    'Session token refreshed for worker pool node-07',
    'Cache segment compacted cleanly in 18ms',
    'Heartbeat ACK received from shard-west-2',
    'Batch commit persisted 128 records cleanly',
  ],
  WARN: [
    'Upstream latency elevated: 412ms on replica-03',
    'Connection pool utilization reached 84%',
    'Retrying idempotent webhook delivery attempt=2',
    'Slow query detected: 280ms on events_idx',
  ],
  ERROR: [
    'Connection timeout waiting for redis-cluster-02',
    'Unhandled rejection on request id=req_9941: ECONNRESET',
    'Circuit breaker OPEN for payment-adapter (5xx threshold)',
    'Sanitized bad query string: <script>alert("xss")</script> rejected',
  ],
  DEBUG: [
    'Evicting LRU entry key=tenant_402 ttl_expired=true',
    'Frame budget check: 2.1ms spent in serializer',
    'Socket keepalive probe sent fd=42',
    'Parsed config snapshot rev=19',
  ],
};

function formatTime(ms) {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const msStr = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${msStr}`;
}

export function createLogEntry(seq, tsMs) {
  // Deterministic realistic distribution (~55% INFO, 20% DEBUG, 15% WARN, 10% ERROR)
  const mod = seq % 20;
  let level = 'INFO';
  if (mod === 3 || mod === 14) level = 'ERROR';
  else if (mod === 6 || mod === 11 || mod === 17) level = 'WARN';
  else if (mod === 2 || mod === 8 || mod === 13 || mod === 19) level = 'DEBUG';

  const pool = MESSAGES[level];
  const msgIdx = ((seq * 7) ^ (seq >> 2)) % pool.length;
  const serviceIdx = ((seq * 3) ^ (seq >> 3)) % SERVICES.length;
  const service = SERVICES[serviceIdx < 0 ? serviceIdx + SERVICES.length : serviceIdx];
  const msg = `${pool[msgIdx < 0 ? msgIdx + pool.length : msgIdx]} [seq=${seq}]`;

  return {
    id: seq,
    time: formatTime(tsMs),
    level,
    service,
    message: msg,
  };
}

/**
 * Generates count initial historical logs efficiently in one batch.
 */
export function generateInitialLogs(count = 50000) {
  const now = Date.now();
  const baseStart = now - count * 20;
  const logs = new Array(count);
  for (let i = 0; i < count; i++) {
    logs[i] = createLogEntry(i + 1, baseStart + i * 20);
  }
  return logs;
}

/**
 * Streams ratePerSec logs continuously via setInterval until stop() is called.
 */
export function startLogStream({ startSeq, ratePerSec = 25, onLog }) {
  let seq = startSeq;
  const intervalMs = Math.max(10, Math.round(1000 / ratePerSec));
  const timerId = window.setInterval(() => {
    seq += 1;
    onLog(createLogEntry(seq, Date.now()));
  }, intervalMs);

  return {
    stop() {
      window.clearInterval(timerId);
    },
  };
}
