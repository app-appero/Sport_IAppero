import AsyncStorage from '@react-native-async-storage/async-storage';

import { splitIntoChunks } from '@/utils/chunks';

/**
 * AsyncStorage con il valore diviso in piu' righe. Su Android una riga oltre ~2 MB si scrive ma non si
 * rilegge ("Row too big to fit into CursorWindow"): la cache delle previsioni la supera, quindi va a pezzi.
 * 256K caratteri restano sotto 1 MB anche con caratteri multi-byte.
 */
const CHUNK_CHARS = 256 * 1024;

const countKey = (key: string) => `${key}::chunks`;
const chunkKey = (key: string, index: number) => `${key}::${index}`;
const chunkKeys = (key: string, from: number, to: number) =>
  Array.from({ length: Math.max(0, to - from) }, (_, i) => chunkKey(key, from + i));

async function storedCount(key: string): Promise<number> {
  const raw = await AsyncStorage.getItem(countKey(key));
  const count = raw == null ? 0 : Number.parseInt(raw, 10);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

export const chunkedStorage = {
  async getItem(key: string): Promise<string | null> {
    const count = await storedCount(key);
    if (count === 0) return null;
    const rows = await AsyncStorage.multiGet(chunkKeys(key, 0, count));
    const parts = rows.map(([, value]) => value);
    return parts.every((part) => part != null) ? parts.join('') : null;
  },
  async setItem(key: string, value: string): Promise<void> {
    const previous = await storedCount(key);
    const chunks = splitIntoChunks(value, CHUNK_CHARS);
    await AsyncStorage.multiSet([
      ...chunks.map((chunk, i): [string, string] => [chunkKey(key, i), chunk]),
      [countKey(key), String(chunks.length)],
    ]);
    if (previous > chunks.length) await AsyncStorage.multiRemove(chunkKeys(key, chunks.length, previous));
  },
  async removeItem(key: string): Promise<void> {
    const count = await storedCount(key);
    await AsyncStorage.multiRemove([countKey(key), ...chunkKeys(key, 0, count)]);
  },
};
