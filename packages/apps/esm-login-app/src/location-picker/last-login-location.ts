export function getLastLoginLocationKey(userUuid: string): string | undefined {
  try {
    const base = new URL(window.openmrsBase ?? '/openmrs', window.location.href);
    const installation = base.origin + base.pathname.replace(/\/+$/, '');
    return `openmrs:login:lastLocation:${encodeURIComponent(installation)}:${userUuid}`;
  } catch {
    return undefined;
  }
}

export function readLastLoginLocation(key?: string): string | undefined {
  try {
    return key ? window.localStorage.getItem(key) || undefined : undefined;
  } catch {
    return undefined;
  }
}

export function saveLastLoginLocation(key: string, locationUuid: string): void {
  try {
    window.localStorage.setItem(key, locationUuid);
  } catch {
    // Browser storage may be blocked or full.
  }
}
