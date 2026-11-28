/**
 * The dashboard's own view types. Every data source (live API, local mock)
 * maps into these, so nothing above the service layer knows where data came from.
 */

export interface Sensor {
  /** Device identifier (DevEUI on the live network). Readings are keyed by it. */
  id: string;
  name: string;
  /** Arabic name when the source has one; the UI falls back to `name`. */
  nameAr?: string;
  /** Neighbourhood as the source spells it, or null when unassigned. */
  neighborhood: string | null;
  neighborhoodAr?: string;
  /** URL-safe key derived from `neighborhood`. */
  neighborhoodId: string;
  latitude: number;
  longitude: number;
  /** Administrative flag: false means the sensor is retired or in maintenance. */
  isActive: boolean;
  installDate?: string;
}

export interface Reading {
  sensorId: string;
  /** Epoch milliseconds. */
  time: number;
  pm25: number;
  pm10: number;
  temperature: number;
  humidity: number;
  pressure?: number;
  aqi: number;
  batteryMv?: number;
  signalStrength?: number;
}

/** One hour-bucketed aggregate for a sensor. */
export interface HourlyPoint {
  sensorId: string;
  /** Epoch milliseconds of the start of the hour. */
  time: number;
  pm25: number;
  pm10: number;
  temperature: number;
  humidity: number;
  maxAqi: number;
  samples: number;
}

/** One hour of the whole network, or of one neighbourhood. */
export interface NetworkHourlyPoint {
  /** Epoch milliseconds of the start of the hour. */
  time: number;
  pm25: number;
  pm10: number;
  temperature: number;
  humidity: number;
  maxAqi: number;
  /** Sensors that reported in the hour. */
  sensors: number;
}

/** Why a node last booted, as its health report says. */
export type ResetReason =
  | 'unknown'
  | 'power_on'
  | 'external'
  | 'software'
  | 'panic'
  | 'watchdog'
  | 'brownout'
  | 'deep_sleep'
  | 'other';

/** How a node itself is doing: its radio link and its own health report. */
export interface NodeHealth {
  sensorId: string;
  /** Of the latest uplink, from the gateway that heard it best. */
  rssi?: number;
  snr?: number;
  gatewayId?: string;
  /** Uplinks lost over the last day or two, in percent; absent until there are enough to tell. */
  lossPercent?: number;
  /** Boots over the last day or two. */
  boots: number;
  /** From the node's health report, sent after every boot and then daily. */
  firmware?: string;
  resetReason?: ResetReason;
  /** Epoch milliseconds. */
  bootedAt?: number;
}

/** Derived from `isActive` and how recently the sensor reported. */
export type SensorStatus = 'online' | 'offline' | 'inactive';

/** How fresh the data on screen is. */
export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'polling';

export type DataSourceKind = 'api' | 'mock';

export type Locale = 'en' | 'ar';
export type Theme = 'light' | 'dark';
