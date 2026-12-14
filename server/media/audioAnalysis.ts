import { analyzeMonoPcmSamples, type AudioBeatAnalysisResult } from '../../shared/audioDsp';

/**
 * Backend PCM WAV decoder & real audio beat/energy analyzer (Phase 08.3.1 Track D).
 * Parses uncompressed RIFF/WAVE PCM buffers (8/16/24/32-bit mono or multi-channel)
 * and runs `analyzeMonoPcmSamples` with zero external binary dependencies.
 */
export function analyzeWavBuffer(buf: Buffer): AudioBeatAnalysisResult | null {
  if (buf.length < 44) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }

  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === 'fmt ' && offset + 24 <= buf.length) {
      audioFormat = buf.readUInt16LE(offset + 8);
      channels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      bitsPerSample = buf.readUInt16LE(offset + 22);
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(chunkSize, buf.length - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (
    dataOffset < 0 ||
    dataSize <= 0 ||
    channels < 1 ||
    sampleRate < 4000 ||
    (audioFormat !== 1 && audioFormat !== 3)
  ) {
    return null;
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameStride = bytesPerSample * channels;
  if (frameStride <= 0) return null;

  const totalFrames = Math.floor(dataSize / frameStride);
  if (totalFrames < sampleRate) return null;

  // Downsample to <= 16 kHz during analysis for fast, memory-safe processing
  const step = Math.max(1, Math.floor(sampleRate / 12000));
  const outLen = Math.floor(totalFrames / step);
  const mono = new Float32Array(outLen);

  for (let outIdx = 0; outIdx < outLen; outIdx++) {
    const framePos = dataOffset + outIdx * step * frameStride;
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      const p = framePos + ch * bytesPerSample;
      if (p + bytesPerSample > buf.length) break;
      if (audioFormat === 3 && bitsPerSample === 32) {
        sum += buf.readFloatLE(p);
      } else if (bitsPerSample === 16) {
        sum += buf.readInt16LE(p) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = buf[p];
        const b1 = buf[p + 1];
        const b2 = buf[p + 2];
        let v = b0 | (b1 << 8) | (b2 << 16);
        if (v & 0x800000) v |= ~0xffffff;
        sum += v / 8388608;
      } else if (bitsPerSample === 8) {
        sum += (buf[p] - 128) / 128;
      }
    }
    mono[outIdx] = sum / channels;
  }

  return analyzeMonoPcmSamples(mono, Math.round(sampleRate / step));
}
