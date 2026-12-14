import { analyzeMonoPcmSamples, type AudioBeatAnalysisResult } from '../../../shared/audioDsp';

/**
 * Browser-side offline Web Audio API beat & energy analyzer (Phase 08.3.1 Track D).
 * Decodes local MP3 / WAV / M4A / OGG / FLAC files entirely offline on the owner's device
 * (zero external network calls) and computes real beat/accent/energy-peak timestamps.
 */
export async function analyzeAudioFileOffline(file: File): Promise<AudioBeatAnalysisResult | null> {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  let ctx: AudioContext | null = null;
  try {
    const arrayBuffer = await file.arrayBuffer();
    ctx = new AudioCtx();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const channels = audioBuffer.numberOfChannels;
    const len = audioBuffer.length;
    const sr = audioBuffer.sampleRate;

    // Mix down to mono and downsample to <= 12 kHz for fast analysis
    const step = Math.max(1, Math.floor(sr / 12000));
    const outLen = Math.floor(len / step);
    const mono = new Float32Array(outLen);

    const chData: Float32Array[] = [];
    for (let c = 0; c < channels; c++) {
      chData.push(audioBuffer.getChannelData(c));
    }

    for (let i = 0; i < outLen; i++) {
      const srcIdx = i * step;
      let sum = 0;
      for (let c = 0; c < channels; c++) {
        sum += chData[c][srcIdx] || 0;
      }
      mono[i] = sum / Math.max(1, channels);
    }

    return analyzeMonoPcmSamples(mono, Math.round(sr / step));
  } catch {
    return null;
  } finally {
    if (ctx) {
      ctx.close().catch(() => {});
    }
  }
}
