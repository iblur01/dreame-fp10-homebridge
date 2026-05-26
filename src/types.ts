import type { PlatformConfig } from 'homebridge';

export interface DreameFP10PlatformConfig extends PlatformConfig {
  username?: string;
  password?: string;
  country?: string;
  scanInterval?: number;
  enableHap?: boolean;
  enableMatter?: boolean;
  devices?: string[];
}

export interface DreameDevice {
  did: string | number;
  bindDomain?: string;
  customName?: string;
  displayName?: string;
  name?: string;
  model?: string;
  subModel?: string;
  mac?: string;
  categoryPath?: string;
  deviceInfo?: {
    displayName?: string;
  };
}

export interface FP10State {
  power?: number;
  mode?: number;
  fanSpeed?: number;
  humidity?: number;
  temperature?: number;
  airQualityLevel?: number;
  pm25?: number;
  tvoc?: number;
  hepaLife?: number;
  hepaDays?: number;
  carbonLife?: number;
  carbonMetric?: number;
  childLock?: number;
  ledBrightness?: number;
  ledBreathe?: number;
  sound?: number;
}
