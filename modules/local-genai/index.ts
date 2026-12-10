import { requireOptionalNativeModule } from 'expo-modules-core';

export type NativeGenAiStatus =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable';

interface LocalGenAiNative {
  getStatusAsync(): Promise<NativeGenAiStatus>;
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

export async function downloadGeminiNanoNative(): Promise<boolean> {
  if (!NativeGenAi) return false;
  try {
    return await NativeGenAi.downloadModelAsync();
  } catch {
    return false;
  }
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
