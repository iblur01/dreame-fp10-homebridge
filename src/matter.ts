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
  clusters: Record<string, unknown>;
  handlers?: Record<string, Record<string, (...args: never[]) => Promise<void>>>;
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
): Promise<void> {
  if (!matterSupported(api)) {
    return;
  }

  const matter = api.matter as unknown as {
    uuid: { generate(value: string): string };
    deviceTypes: Record<string, unknown>;
    registerPlatformAccessories(pluginName: string, platformName: string, accessories: MatterRegistration[]): Promise<void>;
    updateAccessoryState(uuid: string, cluster: string, attributes: Record<string, unknown>): Promise<void>;
  };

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
    deviceType: matter.deviceTypes.AirPurifier ?? matter.deviceTypes.Fan,
    manufacturer: 'Dreame',
    model,
    serialNumber: did,
    clusters: stateToMatterClusters(hapAccessory.getState()),
    handlers: {
      onOff: {
        on: async () => {
          await hapAccessory.setPower(true);
          await updateMatterState(matter, uuid, hapAccessory.getState());
        },
        off: async () => {
          await hapAccessory.setPower(false);
          await updateMatterState(matter, uuid, hapAccessory.getState());
        },
      },
      fanControl: {
        fanModeChange: async (request: unknown) => {
          const mode = Number((request as { fanMode?: number }).fanMode);
          await hapAccessory.setMode(mode === 0 ? FP10_MODE_AUTO : FP10_MODE_MANUAL);
          await updateMatterState(matter, uuid, hapAccessory.getState());
        },
        percentSettingChange: async (request: unknown) => {
          const percent = Number((request as { percentSetting?: number }).percentSetting ?? 0);
          if (percent <= 0) {
            await hapAccessory.setPower(false);
          } else {
            await hapAccessory.setManualSpeed(Math.round(percent / 10));
          }
          await updateMatterState(matter, uuid, hapAccessory.getState());
        },
      },
    },
  };

  await matter.registerPlatformAccessories(pluginName, platformName, [accessory]);
  log.info('Registered Matter accessory for %s', displayName);
}

export async function updateMatterStateForAccessory(
  api: API,
  device: DreameDevice,
  state: FP10State,
): Promise<void> {
  if (!matterSupported(api)) {
    return;
  }
  const matter = api.matter as unknown as {
    uuid: { generate(value: string): string };
    updateAccessoryState(uuid: string, cluster: string, attributes: Record<string, unknown>): Promise<void>;
  };
  await updateMatterState(matter, matter.uuid.generate(`dreame-fp10:${String(device.did)}`), state);
}

function stateToMatterClusters(state: FP10State): Record<string, unknown> {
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
    airQuality: {
      airQuality: matterAirQuality(state.pm25),
    },
    pm25ConcentrationMeasurement: {
      measuredValue: state.pm25,
    },
    totalVolatileOrganicCompoundsConcentrationMeasurement: {
      measuredValue: state.tvoc,
    },
    temperatureMeasurement: {
      measuredValue: typeof state.temperature === 'number' ? Math.round(state.temperature * 100) : undefined,
    },
    relativeHumidityMeasurement: {
      measuredValue: typeof state.humidity === 'number' ? Math.round(state.humidity * 100) : undefined,
    },
    hepaFilterMonitoring: {
      condition: state.hepaLife,
      changeIndication: (state.hepaLife ?? 100) <= 5 ? 1 : 0,
    },
    activatedCarbonFilterMonitoring: {
      condition: state.carbonLife,
    },
  };
}

async function updateMatterState(
  matter: { updateAccessoryState(uuid: string, cluster: string, attributes: Record<string, unknown>): Promise<void> },
  uuid: string,
  state: FP10State,
): Promise<void> {
  const clusters = stateToMatterClusters(state);
  await Promise.all(Object.entries(clusters).map(([cluster, attributes]) => {
    return matter.updateAccessoryState(uuid, cluster, attributes as Record<string, unknown>);
  }));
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
