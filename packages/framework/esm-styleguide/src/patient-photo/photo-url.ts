/** @module @category UI */
import { restBaseUrl } from '@openmrs/esm-api';

type PageLocation = Pick<URL, 'origin' | 'protocol' | 'hostname' | 'port'>;

// The path the server writes for a complex obs value: <openmrsBase>/ws/rest/v1/obs/<uuid>/value.
// The uuid is one path segment of at most 38 characters (the column's size), not necessarily the standard
// hex format, because migrated or synced data can carry other uuids.
function isPhotoValuePath(pathname: string, page: PageLocation): boolean {
  // openmrsBase may be a path or a full URL, so only its path is compared. The origin is checked separately.
  const basePath = new URL(window.openmrsBase, page.origin).pathname.replace(/\/+$/, '');
  const obsPath = `${basePath}${restBaseUrl}/obs/`;
  return pathname.startsWith(obsPath) && /^[\w-]{1,38}\/value$/.test(pathname.slice(obsPath.length));
}

function isThisServer(url: URL, page: PageLocation): boolean {
  if (url.username || url.password) {
    return false;
  }
  // A blob: URL has the origin it was made on, so the scheme has to match too.
  if (url.protocol === page.protocol) {
    return url.origin === page.origin;
  }
  // A TLS-terminating proxy that doesn't pass the scheme on (Cloudflare, for one) makes the server
  // write http:// links for an https:// page. The URL is rebuilt on the page's origin regardless.
  return (
    page.protocol === 'https:' && !page.port && url.protocol === 'http:' && !url.port && url.hostname === page.hostname
  );
}

/**
 * Checks a patient photo link taken from an obs. Only a link that names a complex obs value on this
 * server is accepted, so that a crafted link cannot make the browser contact another site.
 *
 * @param link The `value.links.uri` of the photo obs.
 * @param page The location of the current page.
 * @returns The photo's URL on this origin, or `null` if the link must not be loaded.
 */
export function sameOriginPhotoUrl(link: string | undefined, page: PageLocation = window.location): string | null {
  if (!link) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(link, page.origin);
  } catch {
    return null;
  }
  return isThisServer(url, page) && isPhotoValuePath(url.pathname, page) ? `${page.origin}${url.pathname}` : null;
}
