import { collectFeedBenchmarks } from './perf-metrics.mjs';

for (const result of collectFeedBenchmarks()) {
  console.log(JSON.stringify(result));
}
