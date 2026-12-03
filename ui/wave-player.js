let active;
export function offerPlayback(player, bytes) {
  if (active) URL.revokeObjectURL(active);
  active = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
  player.src = active;
}
