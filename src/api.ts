import crypto from 'node:crypto';

import type { DreameDevice, FP10State } from './types';

const DREAME_SALT = 'RAylYC%fmSKp7%Tq';
const DREAME_USER_AGENT = 'Dreame_Smarthome/2.1.9 (iPhone; iOS 18.4.1; Scale/3.00)';
const DREAME_AUTH_BASIC = 'Basic ZHJlYW1lX2FwcHYxOkFQXmR2QHpAU1FZVnhOODg=';
const DREAME_TENANT_ID = '000000';
const DREAME_RLC = '1c80b3787b2266776bcdc481f37d8fa42ba10a30af81a6df-1';

const FP10_PROPERTIES: Record<keyof FP10State, [number, number]> = {
  power: [2, 1],
  mode: [2, 3],
  fanSpeed: [2, 4],
  humidity: [3, 2],
  temperature: [3, 3],
  airQualityLevel: [3, 4],
  pm25: [3, 5],
  tvoc: [3, 6],
  hepaLife: [4, 1],
  hepaDays: [4, 2],
  carbonLife: [4, 5],
  carbonMetric: [4, 6],
  ledBrightness: [6, 6],
  childLock: [6, 10],
  ledBreathe: [6, 12],
  sound: [6, 17],
};

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  uid?: string;
  tenant_id?: string;
  expires_in?: number;
}

interface DreameResponse {
  code?: number;
  success?: boolean;
  data?: unknown;
}

interface DeviceListData {
  page?: {
    records?: DreameDevice[];
  };
}

interface PropertyResponse {
  code?: number;
  siid?: number;
  piid?: number;
  value?: unknown;
}

export class DreameFP10ApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DreameFP10ApiError';
  }
}

export class DreameCloudClient {
  private readonly sessionHeaders: Record<string, string>;
  private accessToken?: string;
  private refreshToken?: string;
  private tenantId = DREAME_TENANT_ID;
  private tokenExpire = 0;

  constructor(
    private readonly username: string,
    private readonly password: string,
    private readonly country = 'eu',
  ) {
    this.sessionHeaders = {
      'User-Agent': DREAME_USER_AGENT,
      'Accept': '*/*',
    };
  }

  public get apiUrl(): string {
    return `https://${this.country}.iot.dreame.tech:13267`;
  }

  public async login(): Promise<void> {
    const passwordHash = crypto
      .createHash('md5')
      .update(`${this.password}${DREAME_SALT}`)
      .digest('hex');

    const body = new URLSearchParams({
      platform: 'IOS',
      scope: 'all',
      grant_type: 'password',
      username: this.username,
      password: passwordHash,
      type: 'account',
    });

    const headers: Record<string, string> = {
      ...this.sessionHeaders,
      'Authorization': DREAME_AUTH_BASIC,
      'Tenant-Id': DREAME_TENANT_ID,
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    if (this.country === 'cn') {
      headers['Dreame-Rlc'] = DREAME_RLC;
    }

    const response = await this.fetchJson<TokenResponse>(
      `${this.apiUrl}/dreame-auth/oauth/token`,
      {
        method: 'POST',
        headers,
        body,
      },
    );

    if (!response.access_token) {
      throw new DreameFP10ApiError(`Dreame login failed: ${JSON.stringify(response)}`);
    }

    this.accessToken = response.access_token;
    this.refreshToken = response.refresh_token;
    this.tenantId = response.tenant_id ?? DREAME_TENANT_ID;
    this.tokenExpire = Date.now() + ((response.expires_in ?? 3600) - 120) * 1000;
  }

  public async getDevices(): Promise<DreameDevice[]> {
    await this.refreshLogin();
    const response = await this.fetchDreame<DeviceListData>(
      '/dreame-user-iot/iotuserbind/device/listV2',
      {},
    );
    return response.page?.records ?? [];
  }

  public async readState(did: string, host?: string): Promise<FP10State> {
    const state: FP10State = {};

    for (const [key, [siid, piid]] of Object.entries(FP10_PROPERTIES) as Array<[keyof FP10State, [number, number]]>) {
      const value = await this.getProperty(did, siid, piid, host);
      if (typeof value === 'number' || typeof value === 'string') {
        state[key] = typeof value === 'string' ? Number(value) : value;
      }
    }

    return state;
  }

  public async setPower(did: string, on: boolean, host?: string): Promise<void> {
    const result = await this.sendCommand(did, 'action', {
      did,
      siid: 2,
      aiid: 1,
      in: [{ piid: 1, value: on }],
    }, host);

    if (!this.isSuccessResult(result)) {
      throw new DreameFP10ApiError(`Power command failed: ${JSON.stringify(result)}`);
    }
  }

  public async setManualSpeed(did: string, speed: number, host?: string): Promise<void> {
    await this.setProperties(did, [
      { siid: 2, piid: 3, value: 3 },
      { siid: 2, piid: 4, value: speed },
    ], host);
  }

  public async setMode(did: string, mode: number, host?: string): Promise<void> {
    await this.setProperties(did, [{ siid: 2, piid: 3, value: mode }], host);
  }

  public async setChildLock(did: string, enabled: boolean, host?: string): Promise<void> {
    await this.setProperties(did, [{ siid: 6, piid: 10, value: enabled ? 1 : 0 }], host);
  }

  private async getProperty(did: string, siid: number, piid: number, host?: string): Promise<unknown> {
    const result = await this.sendCommand(did, 'get_properties', [{ did, siid, piid }], host);
    if (!Array.isArray(result)) {
      return undefined;
    }

    const item = result.find((candidate: unknown): candidate is PropertyResponse => {
      if (!candidate || typeof candidate !== 'object') {
        return false;
      }
      const property = candidate as PropertyResponse;
      return property.siid === siid && property.piid === piid && property.code === 0;
    });

    return item?.value;
  }

  private async setProperties(
    did: string,
    properties: Array<{ siid: number; piid: number; value: unknown }>,
    host?: string,
  ): Promise<void> {
    const result = await this.sendCommand(
      did,
      'set_properties',
      properties.map(property => ({ did, ...property })),
      host,
    );

    if (!Array.isArray(result) || !result.every(item => item?.code === 0)) {
      throw new DreameFP10ApiError(`Property write failed: ${JSON.stringify(result)}`);
    }
  }

  private async sendCommand(did: string, method: string, params: unknown, host?: string): Promise<unknown> {
    await this.refreshLogin();
    const hostPrefix = host ? `-${host.split('.')[0]}` : '';
    const response = await this.fetchDreame<unknown>(
      `/dreame-iot-com${hostPrefix}/device/sendCommand`,
      {
        did,
        id: 1,
        data: {
          did,
          id: 1,
          method,
          params,
        },
      },
    );

    if (response && typeof response === 'object' && 'result' in response) {
      return (response as { result: unknown }).result;
    }
    return response;
  }

  private async refreshLogin(): Promise<void> {
    if (!this.accessToken) {
      await this.login();
      return;
    }

    if (!this.refreshToken || Date.now() <= this.tokenExpire) {
      return;
    }

    const body = new URLSearchParams({
      platform: 'IOS',
      scope: 'all',
      grant_type: 'refresh_token',
      refresh_token: this.refreshToken,
    });

    try {
      const response = await this.fetchJson<TokenResponse>(
        `${this.apiUrl}/dreame-auth/oauth/token`,
        {
          method: 'POST',
          headers: {
            ...this.sessionHeaders,
            'Authorization': DREAME_AUTH_BASIC,
            'Tenant-Id': this.tenantId,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body,
        },
      );

      if (!response.access_token) {
        await this.login();
        return;
      }

      this.accessToken = response.access_token;
      this.refreshToken = response.refresh_token ?? this.refreshToken;
      this.tokenExpire = Date.now() + ((response.expires_in ?? 3600) - 120) * 1000;
    } catch {
      await this.login();
    }
  }

  private async fetchDreame<T>(path: string, payload: unknown): Promise<T> {
    const response = await this.fetchJson<DreameResponse>(
      `${this.apiUrl}${path}`,
      {
        method: 'POST',
        headers: {
          ...this.sessionHeaders,
          'Authorization': DREAME_AUTH_BASIC,
          'Tenant-Id': this.tenantId,
          'Dreame-Auth': this.accessToken ?? '',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
    );

    if (response.code !== 0 && !response.success) {
      throw new DreameFP10ApiError(`Dreame request failed: ${JSON.stringify(response)}`);
    }

    if (response.data && typeof response.data === 'object' && 'result' in response.data) {
      return (response.data as { result: T }).result;
    }

    return response.data as T;
  }

  private async fetchJson<T>(url: string, init: RequestInit): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });

      const text = await response.text();
      if (!response.ok) {
        throw new DreameFP10ApiError(`HTTP ${response.status}: ${text}`);
      }

      return JSON.parse(text) as T;
    } finally {
      clearTimeout(timeout);
    }
  }

  private isSuccessResult(result: unknown): boolean {
    return Boolean(result && typeof result === 'object' && (result as { code?: number }).code === 0);
  }
}
