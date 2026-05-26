# Matter Mapping

Homebridge 2 exposes Matter through `api.matter` when the bridge is Matter
enabled. The plugin registers one Matter accessory per Dreame FP10.

| FP10 feature | Dreame MiOT | Matter cluster |
| --- | --- | --- |
| Power | action `2.1`, state `2.1` | `onOff` |
| Manual speed | `2.4` with `2.3=3` | `fanControl.percentSetting` |
| Auto/manual mode | `2.3` | `fanControl.fanMode` |
| PM2.5 | `3.5` | `pm25ConcentrationMeasurement` |
| TVOC | `3.6` | `totalVolatileOrganicCompoundsConcentrationMeasurement` |
| Air quality level | `3.4` / PM2.5 derived | `airQuality` |
| Temperature | `3.3` | `temperatureMeasurement` |
| Humidity | `3.2` | `relativeHumidityMeasurement` |
| HEPA life | `4.1`, `4.2` | `hepaFilterMonitoring` |
| Carbon filter life | `4.5`, `4.6` | `activatedCarbonFilterMonitoring` |

The plugin uses `api.matter.deviceTypes.AirPurifier` when present and falls back
to `api.matter.deviceTypes.Fan` for Homebridge builds that expose Fan but not Air
Purifier.
