import type { SupabaseClient } from '@supabase/supabase-js';

const SETTINGS_KEY = 'ai_key_rotation_state';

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
    const { data, error } = await sb
      .from('app_settings')
      .select('setting_value')
      .eq('setting_key', SETTINGS_KEY)
      .maybeSingle();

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
    // Fallback to 0 if table doesn't exist yet or JSON parse fails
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
    await sb.from('app_settings').upsert(
      {
        setting_key: SETTINGS_KEY,
        setting_value: payload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'setting_key' }
    );
  } catch {
    // Non-fatal if app_settings table hasn't been migrated yet
  }
}
