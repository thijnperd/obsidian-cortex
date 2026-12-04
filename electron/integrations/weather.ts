import type { WeatherData, WeatherForecastDay } from '../../src/types/ipc';

function wmoLabel(code: number): string {
  if (code === 0) return 'Clear sky';
  if (code <= 3) return 'Partly cloudy';
  if (code <= 48) return 'Foggy';
  if (code <= 57) return 'Drizzle';
  if (code <= 67) return 'Rain';
  if (code <= 77) return 'Snow';
  if (code <= 82) return 'Rain showers';
  if (code <= 86) return 'Snow showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Cloudy';
}

export async function geocodeCity(city: string): Promise<{ name: string; lat: number; lon: number } | null> {
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      results?: Array<{ name: string; latitude: number; longitude: number }>;
    };
    const first = json.results?.[0];
    if (!first) return null;
    return { name: first.name, lat: first.latitude, lon: first.longitude };
  } catch {
    return null;
  }
}

export async function fetchOpenMeteoWeather(
  city: string,
  lat: number,
  lon: number,
): Promise<WeatherData> {
  let targetCity = city || 'Amsterdam';
  let targetLat = lat;
  let targetLon = lon;

  if (city && (!Number.isFinite(lat) || !Number.isFinite(lon))) {
    const geo = await geocodeCity(city);
    if (geo) {
      targetCity = geo.name;
      targetLat = geo.lat;
      targetLon = geo.lon;
    }
  }

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${targetLat}&longitude=${targetLon}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m` +
    `&hourly=precipitation_probability,weather_code` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&timezone=auto&forecast_days=5`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      hourly?: {
        time?: string[];
        precipitation_probability?: number[];
      };
      daily?: {
        time?: string[];
        weather_code?: number[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
      };
    };

    const nowMs = Date.now();
    let precipAlert: string | null = null;
    const times = data.hourly?.time ?? [];
    const probs = data.hourly?.precipitation_probability ?? [];
    for (let i = 0; i < times.length; i += 1) {
      const tMs = Date.parse(times[i] ?? '');
      if (Number.isFinite(tMs) && tMs >= nowMs && tMs <= nowMs + 12 * 3600_000) {
        if ((probs[i] ?? 0) >= 50) {
          const hour = new Date(tMs).toLocaleTimeString('en-US', {
            hour: 'numeric',
            hour12: true,
          });
          precipAlert = `Rain from ${hour}`;
          break;
        }
      }
    }

    const dailyTimes = data.daily?.time ?? [];
    const forecast: WeatherForecastDay[] = dailyTimes.map((date, idx) => {
      const code = data.daily?.weather_code?.[idx] ?? 0;
      return {
        date,
        tempMax: Math.round(data.daily?.temperature_2m_max?.[idx] ?? 0),
        tempMin: Math.round(data.daily?.temperature_2m_min?.[idx] ?? 0),
        precipProb: Math.round(data.daily?.precipitation_probability_max?.[idx] ?? 0),
        code,
        label: wmoLabel(code),
      };
    });

    const curCode = data.current?.weather_code ?? 0;
    return {
      city: targetCity,
      temperatureC: Math.round(data.current?.temperature_2m ?? 14),
      apparentC: Math.round(data.current?.apparent_temperature ?? 13),
      humidity: Math.round(data.current?.relative_humidity_2m ?? 60),
      windKmh: Math.round(data.current?.wind_speed_10m ?? 12),
      condition: wmoLabel(curCode),
      precipAlert,
      forecast,
      updatedAt: Date.now(),
    };
  } catch {
    return {
      city: targetCity,
      temperatureC: 14,
      apparentC: 13,
      humidity: 62,
      windKmh: 11,
      condition: 'Offline / cached',
      precipAlert: null,
      forecast: [],
      updatedAt: Date.now(),
    };
  }
}
