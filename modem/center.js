export function centered(samples) {
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  return samples.map(value => value - mean);
}
