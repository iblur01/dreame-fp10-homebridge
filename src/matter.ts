import type { API, Logging } from 'homebridge';

import type { DreameFP10PlatformAccessory } from './platformAccessory';
import { FP10_MODE_AUTO, FP10_MODE_MANUAL, FP10_POWER_ON } from './settings';
import type { DreameDevice, FP10State } from './types';

interface MatterRegistration {
  UUID: string;
  displayName: string;
  deviceType: unknown;
  manufacturer: string;
  model: string;
  serialNumber: string;
  context: Record<string, unknown>;
  clusters: Record<string, unknown>;
  parts?: Array<{
    id: string;
    displayName: string;
    deviceType: unknown;
    clusters: Record<string, unknown>;
  }>;
  handlers?: Record<string, Record<string, (...args: never[]) => Promise<void>>>;
}

interface MatterApiFacade {
  uuid: { generate(value: string): string };
  deviceTypes: Record<string, unknown>;
  registerPlatformAccessories(pluginName: string, platformName: string, accessories: MatterRegistration[]): Promise<void>;
  updateAccessoryState(uuid: string, cluster: string, attributes: Record<string, unknown>, partId?: string): Promise<void>;
  getAccessoryState(uuid: string, cluster: string, partId?: string): Promise<Record<string, unknown> | undefined>;
}

export function matterSupported(api: API): boolean {
  return Boolean(api.isMatterAvailable?.() && api.isMatterEnabled?.() && api.matter);
}

export async function registerMatterAccessory(
  log: Logging,
  api: API,
  pluginName: string,
  platformName: string,
  device: DreameDevice,
  hapAccessory: DreameFP10PlatformAccessory,
): Promise<string | undefined> {
  if (!matterSupported(api)) {
    return undefined;
  }

  const matter = api.matter as unknown as MatterApiFacade;

  const did = String(device.did);
  const uuid = matter.uuid.generate(`dreame-fp10:${did}`);
  const displayName = device.customName
    ?? device.displayName
    ?? device.deviceInfo?.displayName
    ?? device.name
    ?? 'Dreame FP10';
  const model = device.model ?? device.subModel ?? 'dreame.airp.u2513';

  const accessory: MatterRegistration = {
    UUID: uuid,
    displayName,
    deviceType: matter.deviceTypes.Fan,
    manufacturer: 'Dreame',
    model,
    serialNumber: did,
    context: { did },
    clusters: fanMatterClusters(hapAccessory.getState()),
    parts: sensorMatterParts(matter, hapAccessory.getState()),
    handlers: {
      onOff: {
        on: async () => {
          await hapAccessory.setPower(true);
          await updateMatterState(log, matter, uuid, hapAccessory.getState());
        },
        off: async () => {
          await hapAccessory.setPower(false);
          await updateMatterState(log, matter, uuid, hapAccessory.getState());
        },
      },
      fanControl: {
        fanModeChange: async (request: unknown) => {
          const mode = Number((request as { fanMode?: number }).fanMode);
          await hapAccessory.setMode(mode === 0 ? FP10_MODE_AUTO : FP10_MODE_MANUAL);
          await updateMatterState(log, matter, uuid, hapAccessory.getState());
        },
        percentSettingChange: async (request: unknown) => {
          const percent = Number((request as { percentSetting?: number }).percentSetting ?? 0);
          if (percent <= 0) {
            await hapAccessory.setPower(false);
          } else {
            await hapAccessory.setManualSpeed(Math.round(percent / 10));
          }
          await updateMatterState(log, matter, uuid, hapAccessory.getState());
        },
      },
    },
  };

  await matter.registerPlatformAccessories(pluginName, platformName, [accessory]);
  const ready = await waitForMatterAccessory(matter, uuid);
  if (!ready) {
    log.warn('Matter accessory %s was not visible after registration; Matter updates are disabled for now.', displayName);
    return undefined;
  }

  log.info('Registered Matter accessory for %s', displayName);
  return uuid;
}

export async function updateMatterStateForAccessory(
  api: API,
  device: DreameDevice,
  state: FP10State,
): Promise<void> {
  if (!matterSupported(api)) {
    return;
  }
  const matter = api.matter as unknown as MatterApiFacade;
  await updateMatterState(
    undefined,
    matter,
    matter.uuid.generate(`dreame-fp10:${String(device.did)}`),
    state,
  );
}

function fanMatterClusters(state: FP10State): Record<string, unknown> {
  return {
    onOff: {
      onOff: state.power === FP10_POWER_ON,
    },
    fanControl: {
      fanMode: state.mode === FP10_MODE_AUTO ? 5 : state.power === FP10_POWER_ON ? 4 : 0,
      fanModeSequence: 4,
      percentSetting: state.power === FP10_POWER_ON ? (state.fanSpeed ?? 0) * 10 : 0,
      percentCurrent: state.power === FP10_POWER_ON ? (state.fanSpeed ?? 0) * 10 : 0,
    },
  };
}

function sensorMatterParts(matter: MatterApiFacade, state: FP10State): MatterRegistration['parts'] {
  const parts: MatterRegistration['parts'] = [];

  if (matter.deviceTypes.AirQualitySensor) {
    parts.push({
      id: 'air-quality',
      displayName: 'Air quality',
      deviceType: matter.deviceTypes.AirQualitySensor,
      clusters: {
        airQuality: {
          airQuality: matterAirQuality(state.pm25),
        },
      },
    });
  }

  if (matter.deviceTypes.TemperatureSensor) {
    parts.push({
      id: 'temperature',
      displayName: 'Temperature',
      deviceType: matter.deviceTypes.TemperatureSensor,
      clusters: {
        temperatureMeasurement: {
          measuredValue: typeof state.temperature === 'number' ? Math.round(state.temperature * 100) : null,
        },
      },
    });
  }

  if (matter.deviceTypes.HumiditySensor) {
    parts.push({
      id: 'humidity',
      displayName: 'Humidity',
      deviceType: matter.deviceTypes.HumiditySensor,
      clusters: {
        relativeHumidityMeasurement: {
          measuredValue: typeof state.humidity === 'number' ? Math.round(state.humidity * 100) : null,
        },
      },
    });
  }

  return parts;
}

function stateToMatterUpdates(state: FP10State): Array<[string, Record<string, unknown>, string?]> {
  return [
    ['onOff', {
      onOff: state.power === FP10_POWER_ON,
    }],
    ['fanControl', {
      fanMode: state.mode === FP10_MODE_AUTO ? 5 : state.power === FP10_POWER_ON ? 4 : 0,
      percentSetting: state.power === FP10_POWER_ON ? (state.fanSpeed ?? 0) * 10 : 0,
      percentCurrent: state.power === FP10_POWER_ON ? (state.fanSpeed ?? 0) * 10 : 0,
    }],
    ['airQuality', {
      airQuality: matterAirQuality(state.pm25),
    }, 'air-quality'],
    ['temperatureMeasurement', {
      measuredValue: typeof state.temperature === 'number' ? Math.round(state.temperature * 100) : null,
    }, 'temperature'],
    ['relativeHumidityMeasurement', {
      measuredValue: typeof state.humidity === 'number' ? Math.round(state.humidity * 100) : null,
    }, 'humidity'],
  ];
}

async function waitForMatterAccessory(matter: MatterApiFacade, uuid: string): Promise<boolean> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const state = await matter.getAccessoryState(uuid, 'fanControl');
      if (state) {
        return true;
      }
    } catch {
      // Homebridge may still be attaching the endpoint.
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return false;
}

async function updateMatterState(
  log: Logging | undefined,
  matter: MatterApiFacade,
  uuid: string,
  state: FP10State,
): Promise<void> {
  for (const [cluster, attributes, partId] of stateToMatterUpdates(state)) {
    try {
      await matter.updateAccessoryState(uuid, cluster, attributes, partId);
    } catch (error) {
      log?.debug('Matter state update skipped for %s/%s: %s', uuid, cluster, String(error));
    }
  }
}

function matterAirQuality(pm25 = 0): number {
  if (pm25 <= 12) {
    return 1;
  }
  if (pm25 <= 35) {
    return 2;
  }
  if (pm25 <= 55) {
    return 3;
  }
  if (pm25 <= 150) {
    return 4;
  }
  return 5;
}
