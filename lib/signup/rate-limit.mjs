/* Best-effort limiter. Counters live on one function instance and reset when
   that instance goes away. Fluid Compute does not share this map. */
export function createRateLimiter({ limit = 8, windowMs = 60_000, now = () => Date.now() } = {}) {
  const buckets = new Map();
  return function allow(key) {
    const ts = now();
    let bucket = buckets.get(key);
    if (!bucket || ts - bucket.start >= windowMs) {
      bucket = { start: ts, count: 0 };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (buckets.size > 5000) {
      for (const old of buckets.keys()) {
        if (old !== key) {
          buckets.delete(old);
          break;
        }
      }
    }
    return bucket.count <= limit;
  };
}
