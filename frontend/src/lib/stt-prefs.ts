import { Store } from '@tauri-apps/plugin-store';

const STORE_FILE = 'settings.json';
const KEYS = {
  alwaysAsk: 'always_ask_model_before_recording',
  defaultModel: 'default_stt_model',
  defaultLanguage: 'default_stt_language',
} as const;

export interface SttPrefs {
  alwaysAsk: boolean;
  defaultModel: string;
  defaultLanguage: string;
}

const DEFAULTS: SttPrefs = {
  alwaysAsk: true,
  defaultModel: 'large-v3-turbo',
  defaultLanguage: 'auto',
};

export async function loadSttPrefs(): Promise<SttPrefs> {
  const store = await Store.load(STORE_FILE);
  const alwaysAsk = (await store.get<boolean>(KEYS.alwaysAsk)) ?? DEFAULTS.alwaysAsk;
  const defaultModel =
    (await store.get<string>(KEYS.defaultModel)) ?? DEFAULTS.defaultModel;
  const defaultLanguage =
    (await store.get<string>(KEYS.defaultLanguage)) ?? DEFAULTS.defaultLanguage;
  return { alwaysAsk, defaultModel, defaultLanguage };
}

export async function saveSttPrefs(prefs: Partial<SttPrefs>): Promise<void> {
  const store = await Store.load(STORE_FILE);
  if (prefs.alwaysAsk !== undefined) await store.set(KEYS.alwaysAsk, prefs.alwaysAsk);
  if (prefs.defaultModel !== undefined) await store.set(KEYS.defaultModel, prefs.defaultModel);
  if (prefs.defaultLanguage !== undefined) await store.set(KEYS.defaultLanguage, prefs.defaultLanguage);
  await store.save();
}
