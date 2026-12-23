const { execFile } = require('child_process');

/** Parses `nvidia-smi --query-gpu=name,memory.used,memory.total,utilization.gpu` output. */
function parseNvidia(csv) {
  const line = String(csv).trim().split('\n')[0];
  if (!line) return null;
  const [name, used, total, util] = line.split(',').map((s) => s.trim());
  const nums = [used, total, util].map(Number);
  if (!name || nums.some((n) => !Number.isFinite(n))) return null;
  return { name, usedMb: nums[0], totalMb: nums[1], utilPct: nums[2] };
}

/** Graphics card state, or null when nvidia-smi is missing or fails. */
function gpuInfo() {
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      ['--query-gpu=name,memory.used,memory.total,utilization.gpu', '--format=csv,noheader,nounits'],
      { timeout: 3000, windowsHide: true },
      (err, stdout) => resolve(err ? null : parseNvidia(stdout)),
    );
  });
}

module.exports = { parseNvidia, gpuInfo };
