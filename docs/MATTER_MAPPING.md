# Matter Mapping

Homebridge 2 exposes Matter through `api.matter` when the bridge is Matter
enabled. In Homebridge 2.0.2, the plugin registers one Matter `Fan` accessory
per Dreame FP10, with child endpoints for supported sensor device types.

| FP10 feature | Dreame MiOT | Homebridge 2.0.2 Matter mapping |
| --- | --- | --- |
| Power | action `2.1`, state `2.1` | `Fan` endpoint, `onOff` |
| Manual speed | `2.4` with `2.3=3` | `Fan` endpoint, `fanControl.percentSetting` |
| Auto/manual mode | `2.3` | `Fan` endpoint, `fanControl.fanMode` |
| Air quality level | `3.4` / PM2.5 derived | `AirQualitySensor` child endpoint, `airQuality` |
| Temperature | `3.3` | `TemperatureSensor` child endpoint, `temperatureMeasurement` |
| Humidity | `3.2` | `HumiditySensor` child endpoint, `relativeHumidityMeasurement` |
| PM2.5 | `3.5` | HAP only for now |
| TVOC | `3.6` | HAP only for now |
| HEPA life | `4.1`, `4.2` | HAP only for now |
| Carbon filter life | `4.5`, `4.6` | HAP only for now |

This avoids sending unknown clusters to Homebridge Matter. The mapping can be
expanded once Homebridge exposes Air Purifier, TVOC, HEPA filter, and activated
carbon filter clusters in the plugin API.
