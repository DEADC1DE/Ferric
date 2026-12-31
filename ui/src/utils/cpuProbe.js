// Time of a fixed bit of work. A long frame while the probe runs slower than at start points at the
// system, not the page.
export function cpuProbeMs() {
  const t0 = performance.now();
  let x = 0;
  for (let i = 0; i < 1000000; i++) x += Math.sqrt(i);
  // The sum has to be used: a build drops the loop when nothing reads its result.
  return x > 0 ? performance.now() - t0 : 0;
}
