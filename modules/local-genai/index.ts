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

export interface NativeGenAiCapabilities {
  status: NativeGenAiStatus;
  modelName: string | null;
  supportsFunctionCalling: boolean;
  supportsSystemPrompt: boolean;
  supportsPrefixCaching: boolean;
  supportsStructuredOutput: boolean;
}

export interface NativeToolParameterSchema {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: string[];
  properties?: Record<string, NativeToolParameterSchema>;
  required?: string[];
  items?: NativeToolParameterSchema;
}

export interface NativeToolDeclaration {
  name: string;
  description: string;
  parameters?: NativeToolParameterSchema;
}

export type NativeChatPart =
  | { type: 'text'; text: string }
  | {
      type: 'functionCall';
      id?: string;
      name: string;
      args: Record<string, unknown>;
    }
  | {
      type: 'functionResponse';
      id?: string;
      name: string;
      response: Record<string, unknown>;
    };

export interface NativeChatContent {
  role: 'user' | 'model';
  parts: NativeChatPart[];
}

export interface NativeChatTurnRequest {
  sessionId?: string;
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  tools?: NativeToolDeclaration[];
  contents: NativeChatContent[];
}

export interface NativeFunctionCallResult {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface NativeChatTurnResponse {
  text: string | null;
  functionCalls: NativeFunctionCallResult[];
  error?: string;
}

interface LocalGenAiNative {
  getStatusAsync(): Promise<NativeGenAiStatus>;
  getCapabilitiesAsync(): Promise<NativeGenAiCapabilities>;
  getDownloadStateAsync(): Promise<NativeGenAiDownloadState>;
  startDownloadAsync(): Promise<NativeGenAiDownloadState>;
  downloadModelAsync(): Promise<boolean>;
  generateTextAsync(
    prompt: string,
    temperature: number,
    maxOutputTokens: number
  ): Promise<string | null>;
  generateChatTurnAsync(requestJson: string): Promise<string | null>;
  deleteSessionCacheAsync(sessionId: string): Promise<boolean>;
}

const NativeGenAi =
  requireOptionalNativeModule<LocalGenAiNative>('LocalGenAi');

export const UNAVAILABLE_CAPABILITIES: NativeGenAiCapabilities = {
  status: 'unavailable',
  modelName: null,
  supportsFunctionCalling: false,
  supportsSystemPrompt: false,
  supportsPrefixCaching: false,
  supportsStructuredOutput: false,
};

export async function getGeminiNanoStatusNative(): Promise<NativeGenAiStatus> {
  if (!NativeGenAi) return 'unavailable';
  try {
    return await NativeGenAi.getStatusAsync();
  } catch {
    return 'unavailable';
  }
}

export async function getGeminiNanoCapabilitiesNative(): Promise<NativeGenAiCapabilities> {
  if (!NativeGenAi) return UNAVAILABLE_CAPABILITIES;
  try {
    if (typeof NativeGenAi.getCapabilitiesAsync === 'function') {
      const caps = await NativeGenAi.getCapabilitiesAsync();
      return {
        status: caps.status ?? 'unavailable',
        modelName: caps.modelName ?? null,
        supportsFunctionCalling: Boolean(caps.supportsFunctionCalling),
        supportsSystemPrompt: Boolean(caps.supportsSystemPrompt),
        supportsPrefixCaching: Boolean(caps.supportsPrefixCaching),
        supportsStructuredOutput: Boolean(caps.supportsStructuredOutput),
      };
    }
    const status = await NativeGenAi.getStatusAsync();
    return { ...UNAVAILABLE_CAPABILITIES, status };
  } catch {
    return UNAVAILABLE_CAPABILITIES;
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

export async function generateGeminiNanoChatTurnNative(
  request: NativeChatTurnRequest
): Promise<NativeChatTurnResponse | null> {
  if (!NativeGenAi || typeof NativeGenAi.generateChatTurnAsync !== 'function') {
    return null;
  }
  try {
    const raw = await NativeGenAi.generateChatTurnAsync(JSON.stringify(request));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NativeChatTurnResponse>;
    if (parsed.error) {
      return { text: null, functionCalls: [], error: parsed.error };
    }
    return {
      text: typeof parsed.text === 'string' && parsed.text.trim() ? parsed.text.trim() : null,
      functionCalls: Array.isArray(parsed.functionCalls)
        ? parsed.functionCalls
            .filter((fc) => fc && typeof fc.name === 'string' && fc.name.trim().length > 0)
            .map((fc) => ({
              id: typeof fc.id === 'string' ? fc.id : undefined,
              name: fc.name.trim(),
              args:
                fc.args && typeof fc.args === 'object' && !Array.isArray(fc.args)
                  ? (fc.args as Record<string, unknown>)
                  : {},
            }))
        : [],
    };
  } catch {
    return null;
  }
}

export async function deleteGeminiNanoSessionCacheNative(
  sessionId: string
): Promise<boolean> {
  if (!NativeGenAi || typeof NativeGenAi.deleteSessionCacheAsync !== 'function') {
    return false;
  }
  try {
    return await NativeGenAi.deleteSessionCacheAsync(sessionId);
  } catch {
    return false;
  }
}
