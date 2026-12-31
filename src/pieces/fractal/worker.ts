// Web worker for the reference engine: high-precision reference orbits and
// target choice, off the main thread so the dive never stutters.

import { type BigPointJson, pointFromJson } from './bigfixed';
import { type ReferenceFractal, type ReferenceOrbit, referenceOrbit } from './reference';
import { type TargetJob, runTargetJob } from './target';

const cache = new Map<string, ReferenceOrbit>();
const key = (f: ReferenceFractal, p: BigPointJson, length: number) => `${f}|${p.x}|${p.y}|${p.bits}|${length}`;

function orbitFor(f: ReferenceFractal, p: BigPointJson, length: number): ReferenceOrbit {
  const k = key(f, p, length);
  let o = cache.get(k);
  if (!o) {
    o = referenceOrbit(f, pointFromJson(p), length);
    cache.set(k, o);
  }
  return o;
}

self.onmessage = (e: MessageEvent<TargetJob>) => {
  const job = e.data;
  try {
    const ref = orbitFor(job.fractal, job.ref, job.refLength);
    const result = runTargetJob(job, ref);
    // keep only the orbit the view will be drawn against next
    cache.clear();
    cache.set(key(job.fractal, result.target, job.newRefLength), {
      orbit: result.orbit, length: result.length, escaped: result.escaped,
    });
    const copy = result.orbit.slice();
    (self as unknown as Worker).postMessage({ ...result, orbit: copy }, [copy.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: job.id, error: String((err as Error)?.message ?? err) });
  }
};
