export const PLATFORM_NAME = 'DreameFP10';
export const PLUGIN_NAME = 'homebridge-dreame-fp10';

export const SUPPORTED_MODELS = new Set(['dreame.airp.u2513']);

export const DEFAULT_COUNTRY = 'eu';
export const DEFAULT_SCAN_INTERVAL = 10;

export const FP10_POWER_ON = 1;
export const FP10_POWER_STANDBY = 2;

export const FP10_MODE_AUTO = 0;
export const FP10_MODE_SLEEP = 2;
export const FP10_MODE_MANUAL = 3;
export const FP10_MODE_PET = 4;

export const FP10_SPEED_MIN = 1;
export const FP10_SPEED_MAX = 10;

export const PRESET_TO_MODE: Record<string, number> = {
  auto: FP10_MODE_AUTO,
  sleep: FP10_MODE_SLEEP,
  manual: FP10_MODE_MANUAL,
  pet: FP10_MODE_PET,
};
