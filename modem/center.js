export function center(samples) {
  let sum = 0;
  for (const value of samples) sum += value;
  const mean = sum / samples.length;
  const output = new Float32Array(samples.length);
  for (let index = 0; index < samples.length; index++) output[index] = samples[index] - mean;
  return output;
}

export function centerTracks(tracks) {
  return tracks.map(center);
}
