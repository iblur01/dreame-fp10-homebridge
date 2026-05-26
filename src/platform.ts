import type {
  API,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  Service,
} from 'homebridge';

import { DreameCloudClient } from './api';
import { matterSupported, registerMatterAccessory, updateMatterStateForAccessory } from './matter';
import { DreameFP10PlatformAccessory } from './platformAccessory';
import {
  DEFAULT_COUNTRY,
  DEFAULT_SCAN_INTERVAL,
  PLATFORM_NAME,
  PLUGIN_NAME,
  SUPPORTED_MODELS,
} from './settings';
import type { DreameDevice, DreameFP10PlatformConfig } from './types';

export class DreameFP10Platform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service;
  private readonly accessories = new Map<string, PlatformAccessory>();
  private readonly activeAccessories: DreameFP10PlatformAccessory[] = [];

  constructor(
    public readonly log: Logging,
    public readonly config: DreameFP10PlatformConfig,
    public readonly api: API,
  ) {
    this.Service = this.api.hap.Service;

    this.api.on('didFinishLaunching', () => {
      this.discoverDevices().catch(error => {
        this.log.error('Dreame FP10 discovery failed:', error);
      });
    });

    this.api.on('shutdown', () => {
      for (const accessory of this.activeAccessories) {
        accessory.stop();
      }
    });
  }

  public configureAccessory(accessory: PlatformAccessory): void {
    this.accessories.set(accessory.UUID, accessory);
  }

  private async discoverDevices(): Promise<void> {
    if (!this.config.username || !this.config.password) {
      this.log.error('Missing Dreame username or password in Homebridge config.');
      return;
    }

    const client = new DreameCloudClient(
      this.config.username,
      this.config.password,
      this.config.country ?? DEFAULT_COUNTRY,
    );
    await client.login();

    const devices = (await client.getDevices()).filter(device => this.isSupportedDevice(device));
    if (!devices.length) {
      this.log.warn('No supported Dreame FP10 air purifier found on this account.');
      return;
    }

    const enabledMatter = this.config.enableMatter !== false && matterSupported(this.api);
    if (this.config.enableMatter !== false && !enabledMatter) {
      this.log.info('Matter is not enabled for this Homebridge bridge; HAP support will still run.');
    }

    for (const device of devices) {
      await this.setupDevice(client, device, enabledMatter);
    }
  }

  private async setupDevice(
    client: DreameCloudClient,
    device: DreameDevice,
    enabledMatter: boolean,
  ): Promise<void> {
    const uuid = this.api.hap.uuid.generate(`dreame-fp10:${String(device.did)}`);
    const existingAccessory = this.accessories.get(uuid);
    const accessory = existingAccessory ?? new this.api.platformAccessory(this.deviceName(device), uuid);

    accessory.context.device = device;

    let matterUuid: string | undefined;
    const fp10Accessory = new DreameFP10PlatformAccessory(
      this.log,
      this.api,
      client,
      accessory,
      device,
      this.scanInterval,
      async state => {
        if (matterUuid) {
          await updateMatterStateForAccessory(this.api, device, state);
        }
      },
    );
    this.activeAccessories.push(fp10Accessory);

    if (this.config.enableHap !== false) {
      if (!existingAccessory) {
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      } else {
        this.api.updatePlatformAccessories([accessory]);
      }
    } else if (existingAccessory) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
    }

    await fp10Accessory.start();

    if (enabledMatter) {
      matterUuid = await registerMatterAccessory(
        this.log,
        this.api,
        PLUGIN_NAME,
        PLATFORM_NAME,
        device,
        fp10Accessory,
      );
    }

    this.log.info('Configured Dreame FP10 accessory: %s', this.deviceName(device));
  }

  private isSupportedDevice(device: DreameDevice): boolean {
    const allowList = this.config.devices ?? [];
    if (allowList.length && !allowList.includes(String(device.did))) {
      return false;
    }

    const model = device.model ?? device.subModel ?? '';
    return SUPPORTED_MODELS.has(model) || (device.categoryPath ?? '').endsWith('/airp');
  }

  private get scanInterval(): number {
    const configured = Number(this.config.scanInterval ?? DEFAULT_SCAN_INTERVAL);
    return Math.max(5, Math.min(60, configured));
  }

  private deviceName(device: DreameDevice): string {
    return device.customName
      ?? device.displayName
      ?? device.deviceInfo?.displayName
      ?? device.name
      ?? 'Dreame FP10';
  }
}
