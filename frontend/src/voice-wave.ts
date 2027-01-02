// At 20 peaks per second, the display holds 3.2 seconds of microphone input.
export function voiceWave() {
  const peaks: number[] = [];
  const heights: number[] = [];
  let height = 0;
  return (peak: number) => {
    peaks.push(peak);
    if (peaks.length > 64) peaks.shift();

    // Limit how far sustained speech can raise the estimated noise floor.
    const sorted = [...peaks].sort((a, b) => a - b);
    const background = sorted[Math.floor(peaks.length / 4)];
    const floor = Math.min(1664, Math.max(512, background * 1.5));
    const level = Math.max(0, peak - floor) / (32768 - floor);

    // Respond immediately to louder sounds and fade across short syllable gaps.
    // Only apply the current threshold to the newest bar.
    height = Math.max(25 * Math.sqrt(level), height * 0.55);
    heights.push(Math.round(height));
    if (heights.length > 64) heights.shift();
    return heights;
  };
}
