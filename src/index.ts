import type { API } from 'homebridge';

import { DreameFP10Platform } from './platform';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings';

export = (api: API): void => {
  api.registerPlatform(PLUGIN_NAME, PLATFORM_NAME, DreameFP10Platform);
};
