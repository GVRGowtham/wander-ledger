import { requireOptionalNativeModule } from 'expo-modules-core';

export type NativeGenAiStatus =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable';

export interface NativeGenAiDownloadState {
  status: NativeGenAiStatus;
  bytesDownloaded: number;
  totalBytes: number;
  error: string | null;
}

interface LocalGenAiNative {
  getStatusAsync(): Promise<NativeGenAiStatus>;
  getDownloadStateAsync(): Promise<NativeGenAiDownloadState>;
  startDownloadAsync(): Promise<NativeGenAiDownloadState>;
  downloadModelAsync(): Promise<boolean>;
  generateTextAsync(
    prompt: string,
    temperature: number,
    maxOutputTokens: number
  ): Promise<string | null>;
}

const NativeGenAi =
  requireOptionalNativeModule<LocalGenAiNative>('LocalGenAi');

export async function getGeminiNanoStatusNative(): Promise<NativeGenAiStatus> {
  if (!NativeGenAi) return 'unavailable';
  try {
    return await NativeGenAi.getStatusAsync();
  } catch {
    return 'unavailable';
  }
}

export async function getGeminiNanoDownloadStateNative(): Promise<NativeGenAiDownloadState> {
  if (!NativeGenAi) {
    return { status: 'unavailable', bytesDownloaded: 0, totalBytes: 0, error: null };
  }
  try {
    return await NativeGenAi.getDownloadStateAsync();
  } catch {
    return { status: 'unavailable', bytesDownloaded: 0, totalBytes: 0, error: null };
  }
}

export async function startGeminiNanoDownloadNative(): Promise<NativeGenAiDownloadState> {
  if (!NativeGenAi) {
    return {
      status: 'unavailable',
      bytesDownloaded: 0,
      totalBytes: 0,
      error: 'On-device Gemini Nano is only available in Android release builds.',
    };
  }
  try {
    return await NativeGenAi.startDownloadAsync();
  } catch {
    return {
      status: 'downloadable',
      bytesDownloaded: 0,
      totalBytes: 0,
      error: 'Could not start Android AICore download. Check Wi-Fi and battery level.',
    };
  }
}

export async function downloadGeminiNanoNative(): Promise<boolean> {
  const res = await startGeminiNanoDownloadNative();
  return res.status === 'available';
}

export async function generateGeminiNanoTextNative(
  prompt: string,
  temperature = 0.2,
  maxOutputTokens = 256
): Promise<string | null> {
  if (!NativeGenAi) return null;
  try {
    return await NativeGenAi.generateTextAsync(prompt, temperature, maxOutputTokens);
  } catch {
    return null;
  }
}
