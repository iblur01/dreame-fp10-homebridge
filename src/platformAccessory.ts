import type {
  API,
  CharacteristicValue,
  Logging,
  PlatformAccessory,
  Service,
} from 'homebridge';

import { DreameCloudClient } from './api';
import {
  FP10_MODE_AUTO,
  FP10_MODE_MANUAL,
  FP10_POWER_ON,
  FP10_SPEED_MAX,
  FP10_SPEED_MIN,
} from './settings';
import type { DreameDevice, FP10State } from './types';

export class DreameFP10PlatformAccessory {
  private readonly Service;
  private readonly Characteristic;
  private readonly informationService: Service;
  private readonly purifierService: Service;
  private readonly airQualityService: Service;
  private readonly temperatureService: Service;
  private readonly humidityService: Service;
  private readonly filterService: Service;
  private state: FP10State = {};
  private pollTimer?: NodeJS.Timeout;

  constructor(
    private readonly log: Logging,
    private readonly api: API,
    private readonly client: DreameCloudClient,
    private readonly accessory: PlatformAccessory,
    private readonly device: DreameDevice,
    private readonly scanInterval: number,
    private readonly stateUpdated?: (state: FP10State) => void | Promise<void>,
  ) {
    this.Service = this.api.hap.Service;
    this.Characteristic = this.api.hap.Characteristic;

    this.informationService = this.accessory.getService(this.Service.AccessoryInformation)
      ?? this.accessory.addService(this.Service.AccessoryInformation);
    this.purifierService = this.accessory.getService(this.Service.AirPurifier)
      ?? this.accessory.addService(this.Service.AirPurifier);
    this.airQualityService = this.accessory.getService(this.Service.AirQualitySensor)
      ?? this.accessory.addService(this.Service.AirQualitySensor);
    this.temperatureService = this.accessory.getService(this.Service.TemperatureSensor)
      ?? this.accessory.addService(this.Service.TemperatureSensor);
    this.humidityService = this.accessory.getService(this.Service.HumiditySensor)
      ?? this.accessory.addService(this.Service.HumiditySensor);
    this.filterService = this.accessory.getService(this.Service.FilterMaintenance)
      ?? this.accessory.addService(this.Service.FilterMaintenance);

    this.configureInformation();
    this.configurePurifierService();
    this.configureSensorServices();
  }

  public async start(): Promise<void> {
    await this.refresh();
    this.pollTimer = setInterval(() => {
      this.refresh().catch(error => this.log.warn('FP10 refresh failed:', error));
    }, this.scanInterval * 1000);
  }

  public stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
  }

  public getState(): FP10State {
    return this.state;
  }

  public async setPower(on: boolean): Promise<void> {
    await this.client.setPower(this.did, on, this.host);
    this.state = { ...this.state, power: on ? 1 : 2 };
    this.updateHapState();
  }

  public async setManualSpeed(speed: number): Promise<void> {
    const clamped = Math.max(FP10_SPEED_MIN, Math.min(FP10_SPEED_MAX, speed));
    await this.client.setManualSpeed(this.did, clamped, this.host);
    this.state = { ...this.state, mode: FP10_MODE_MANUAL, fanSpeed: clamped, power: FP10_POWER_ON };
    this.updateHapState();
  }

  public async setMode(mode: number): Promise<void> {
    await this.client.setMode(this.did, mode, this.host);
    this.state = { ...this.state, mode, power: FP10_POWER_ON };
    this.updateHapState();
  }

  private configureInformation(): void {
    this.informationService
      .setCharacteristic(this.Characteristic.Manufacturer, 'Dreame')
      .setCharacteristic(this.Characteristic.Model, this.model)
      .setCharacteristic(this.Characteristic.Name, this.name)
      .setCharacteristic(this.Characteristic.SerialNumber, this.did);

    if (this.device.mac) {
      this.informationService.setCharacteristic(this.Characteristic.HardwareRevision, this.device.mac);
    }
  }

  private configurePurifierService(): void {
    this.purifierService.setCharacteristic(this.Characteristic.Name, this.name);

    this.purifierService.getCharacteristic(this.Characteristic.Active)
      .onGet(() => this.state.power === FP10_POWER_ON
        ? this.Characteristic.Active.ACTIVE
        : this.Characteristic.Active.INACTIVE)
      .onSet(async value => {
        await this.setPower(value === this.Characteristic.Active.ACTIVE);
      });

    this.purifierService.getCharacteristic(this.Characteristic.CurrentAirPurifierState)
      .onGet(() => this.state.power === FP10_POWER_ON
        ? this.Characteristic.CurrentAirPurifierState.PURIFYING_AIR
        : this.Characteristic.CurrentAirPurifierState.INACTIVE);

    this.purifierService.getCharacteristic(this.Characteristic.TargetAirPurifierState)
      .onGet(() => this.state.mode === FP10_MODE_MANUAL
        ? this.Characteristic.TargetAirPurifierState.MANUAL
        : this.Characteristic.TargetAirPurifierState.AUTO)
      .onSet(async value => {
        await this.setMode(
          value === this.Characteristic.TargetAirPurifierState.MANUAL
            ? FP10_MODE_MANUAL
            : FP10_MODE_AUTO,
        );
      });

    this.purifierService.getCharacteristic(this.Characteristic.RotationSpeed)
      .setProps({ minValue: 0, maxValue: 100, minStep: 10 })
      .onGet(() => this.state.power === FP10_POWER_ON ? (this.state.fanSpeed ?? 0) * 10 : 0)
      .onSet(async value => {
        const percentage = Number(value);
        if (percentage <= 0) {
          await this.setPower(false);
          return;
        }
        await this.setManualSpeed(Math.round(percentage / 10));
      });

    this.purifierService.getCharacteristic(this.Characteristic.LockPhysicalControls)
      .onGet(() => this.state.childLock === 1
        ? this.Characteristic.LockPhysicalControls.CONTROL_LOCK_ENABLED
        : this.Characteristic.LockPhysicalControls.CONTROL_LOCK_DISABLED)
      .onSet(async value => {
        await this.client.setChildLock(
          this.did,
          value === this.Characteristic.LockPhysicalControls.CONTROL_LOCK_ENABLED,
          this.host,
        );
        this.state = {
          ...this.state,
          childLock: value === this.Characteristic.LockPhysicalControls.CONTROL_LOCK_ENABLED ? 1 : 0,
        };
        this.updateHapState();
      });
  }

  private configureSensorServices(): void {
    this.airQualityService.getCharacteristic(this.Characteristic.AirQuality)
      .onGet(() => this.hapAirQuality());

    this.airQualityService.getCharacteristic(this.Characteristic.PM2_5Density)
      .onGet(() => this.state.pm25 ?? 0);

    if (this.Characteristic.VOCDensity) {
      this.airQualityService.getCharacteristic(this.Characteristic.VOCDensity)
        .onGet(() => this.state.tvoc ?? 0);
    }

    this.temperatureService.getCharacteristic(this.Characteristic.CurrentTemperature)
      .onGet(() => this.state.temperature ?? 0);

    this.humidityService.getCharacteristic(this.Characteristic.CurrentRelativeHumidity)
      .onGet(() => this.state.humidity ?? 0);

    this.filterService.getCharacteristic(this.Characteristic.FilterLifeLevel)
      .onGet(() => this.state.hepaLife ?? 0);

    this.filterService.getCharacteristic(this.Characteristic.FilterChangeIndication)
      .onGet(() => (this.state.hepaLife ?? 100) <= 5
        ? this.Characteristic.FilterChangeIndication.CHANGE_FILTER
        : this.Characteristic.FilterChangeIndication.FILTER_OK);
  }

  private async refresh(): Promise<void> {
    this.state = await this.client.readState(this.did, this.host);
    this.updateHapState();
  }

  private updateHapState(): void {
    this.purifierService.updateCharacteristic(
      this.Characteristic.Active,
      this.state.power === FP10_POWER_ON
        ? this.Characteristic.Active.ACTIVE
        : this.Characteristic.Active.INACTIVE,
    );
    this.purifierService.updateCharacteristic(
      this.Characteristic.CurrentAirPurifierState,
      this.state.power === FP10_POWER_ON
        ? this.Characteristic.CurrentAirPurifierState.PURIFYING_AIR
        : this.Characteristic.CurrentAirPurifierState.INACTIVE,
    );
    this.purifierService.updateCharacteristic(
      this.Characteristic.TargetAirPurifierState,
      this.state.mode === FP10_MODE_MANUAL
        ? this.Characteristic.TargetAirPurifierState.MANUAL
        : this.Characteristic.TargetAirPurifierState.AUTO,
    );
    this.purifierService.updateCharacteristic(
      this.Characteristic.RotationSpeed,
      this.state.power === FP10_POWER_ON ? (this.state.fanSpeed ?? 0) * 10 : 0,
    );
    this.purifierService.updateCharacteristic(
      this.Characteristic.LockPhysicalControls,
      this.state.childLock === 1
        ? this.Characteristic.LockPhysicalControls.CONTROL_LOCK_ENABLED
        : this.Characteristic.LockPhysicalControls.CONTROL_LOCK_DISABLED,
    );
    this.airQualityService.updateCharacteristic(this.Characteristic.AirQuality, this.hapAirQuality());
    this.airQualityService.updateCharacteristic(this.Characteristic.PM2_5Density, this.state.pm25 ?? 0);
    if (this.Characteristic.VOCDensity) {
      this.airQualityService.updateCharacteristic(this.Characteristic.VOCDensity, this.state.tvoc ?? 0);
    }
    this.temperatureService.updateCharacteristic(this.Characteristic.CurrentTemperature, this.state.temperature ?? 0);
    this.humidityService.updateCharacteristic(this.Characteristic.CurrentRelativeHumidity, this.state.humidity ?? 0);
    this.filterService.updateCharacteristic(this.Characteristic.FilterLifeLevel, this.state.hepaLife ?? 0);
    void this.stateUpdated?.(this.state);
  }

  private hapAirQuality(): CharacteristicValue {
    const pm25 = this.state.pm25 ?? 0;
    if (pm25 <= 12) {
      return this.Characteristic.AirQuality.EXCELLENT;
    }
    if (pm25 <= 35) {
      return this.Characteristic.AirQuality.GOOD;
    }
    if (pm25 <= 55) {
      return this.Characteristic.AirQuality.FAIR;
    }
    if (pm25 <= 150) {
      return this.Characteristic.AirQuality.INFERIOR;
    }
    return this.Characteristic.AirQuality.POOR;
  }

  private get did(): string {
    return String(this.device.did);
  }

  private get host(): string | undefined {
    return this.device.bindDomain;
  }

  private get name(): string {
    return this.device.customName
      ?? this.device.displayName
      ?? this.device.deviceInfo?.displayName
      ?? this.device.name
      ?? 'Dreame FP10';
  }

  private get model(): string {
    return this.device.model ?? this.device.subModel ?? 'dreame.airp.u2513';
  }
}
