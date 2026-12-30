import type { SupabaseClient } from '@supabase/supabase-js';

const SETTINGS_KEY = 'ai_key_rotation_state';
const DB_LOOKUP_TIMEOUT_MS = 1_500;

interface KeyRotationDbState {
  activeIndex: number;
  lastRotatedAt: string;
  lastWorkingKeyHash?: string;
  cooldowns?: Record<string, number>;
}

export async function getWorkingAiKeyIndexFromDb(
  sb: SupabaseClient | null,
  totalKeys: number
): Promise<number> {
  if (!sb || totalKeys <= 1) return 0;

  try {
    const queryPromise = sb
      .from('app_settings')
      .select('setting_value')
      .eq('setting_key', SETTINGS_KEY)
      .maybeSingle();

    const timeoutPromise = new Promise<any>((_, reject) =>
      setTimeout(() => reject(new Error('Supabase settings timeout')), DB_LOOKUP_TIMEOUT_MS)
    );

    const { data, error } = await Promise.race([queryPromise, timeoutPromise]);

    if (error || !data || !data.setting_value) {
      return 0;
    }

    const parsed =
      typeof data.setting_value === 'string'
        ? (JSON.parse(data.setting_value) as KeyRotationDbState)
        : (data.setting_value as KeyRotationDbState);

    const idx = Number(parsed.activeIndex);
    if (Number.isFinite(idx) && idx >= 0 && idx < totalKeys) {
      return idx;
    }
  } catch {
    // Fallback to 0 if table doesn't exist yet, timeout occurs, or parse fails
  }

  return 0;
}

export async function saveWorkingAiKeyIndexToDb(
  sb: SupabaseClient | null,
  activeIndex: number,
  totalKeys: number
): Promise<void> {
  if (!sb || totalKeys <= 1) return;

  const validIndex = Math.max(0, Math.min(activeIndex, totalKeys - 1));
  const payload: KeyRotationDbState = {
    activeIndex: validIndex,
    lastRotatedAt: new Date().toISOString(),
  };

  try {
    const upsertPromise = sb.from('app_settings').upsert(
      {
        setting_key: SETTINGS_KEY,
        setting_value: payload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'setting_key' }
    );

    const timeoutPromise = new Promise<any>((_, reject) =>
      setTimeout(() => reject(new Error('Supabase settings timeout')), DB_LOOKUP_TIMEOUT_MS)
    );

    await Promise.race([upsertPromise, timeoutPromise]);
  } catch {
    // Non-fatal if app_settings table hasn't been migrated yet or timeout occurs
  }
}
