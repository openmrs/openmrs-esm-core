/** @module @category API */
import { isPlainObject, trimEnd } from 'lodash-es';
import { getConfig } from '@openmrs/esm-config';
import { clearHistory, navigate } from '@openmrs/esm-navigation';
import type { FetchResponse } from './types';
import { defaultRedirectAuthFailureUrl, type EsmApiConfigObject } from './config-schema';

/** The base URL for the OpenMRS REST API (e.g., '/ws/rest/v1'). */
export const restBaseUrl = '/ws/rest/v1';
/** The base URL for the OpenMRS FHIR R4 API (e.g., '/ws/fhir2/R4'). */
export const fhirBaseUrl = '/ws/fhir2/R4';
/** The endpoint for session management operations. */
export const sessionEndpoint = `${restBaseUrl}/session`;

/**
 * Append `path` to the OpenMRS SPA base.
 *
 * @param path The path to append to the OpenMRS base URL.
 * @returns The full URL with the OpenMRS base prepended. If the path is already
 *   an absolute URL (starting with 'http'), it is returned unchanged.
 *
 * @example
 *
 * ```ts
 * makeUrl('/foo/bar');
 * // => '/openmrs/foo/bar'
 * ```
 */
export function makeUrl(path: string) {
  if (path && path.startsWith('http')) {
    return path;
  } else if (path[0] !== '/') {
    // ensure path starts with /
    path = '/' + path;
  }

  return window.openmrsBase + path;
}

/**
 * Whether `requestUrl` is on the same origin as the API at `apiPath` (under the OpenMRS base)
 * and its path is that API's path or below it. Paths are compared with repeated slashes
 * collapsed, because pagination links may omit the extra slash introduced by an openmrsBase
 * with a trailing slash.
 */
function isUnderApiPath(requestUrl: URL, apiPath: string) {
  const apiUrl = new URL(makeUrl(apiPath), window.location.href);
  const requestPath = requestUrl.pathname.replace(/\/{2,}/g, '/');
  const basePath = apiUrl.pathname.replace(/\/{2,}/g, '/');
  return requestUrl.origin === apiUrl.origin && (requestPath === basePath || requestPath.startsWith(`${basePath}/`));
}

/**
 * Moves a link the server returned, such as a next-page link, onto the origin OpenMRS is reached at (by
 * default that of `window.openmrsBase`). The backend can name an origin the browser cannot reach, such as
 * its own port behind a frontend proxy. A link whose path is not under the OpenMRS web services path is
 * returned unchanged, since it does not point at OpenMRS. When `window.openmrsBase` is unset, as in a test
 * environment, the app shell's default base `/openmrs` is used.
 *
 * @param uri The absolute link from the server's response.
 * @param origin The origin to move the link onto. Defaults to the origin of `window.openmrsBase`.
 * @returns The link on `origin`, or `uri` unchanged when its path is not under `<openmrsBase>/ws/`.
 */
export function toApiOrigin(uri: string, origin?: string): string {
  const base = new URL(window.openmrsBase ?? '/openmrs', window.location.href);
  const url = new URL(uri);
  if (!url.pathname.startsWith(`${trimEnd(base.pathname, '/')}/ws/`)) {
    return uri;
  }
  return `${origin ?? base.origin}${url.pathname}${url.search}${url.hash}`;
}

/**
 * The openmrsFetch function is a wrapper around the
 * [browser's built-in fetch function](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch),
 * with extra handling for OpenMRS-specific API behaviors, such as
 * request headers, authentication, authorization, and the API urls.
 *
 * @param path A string url to make the request to. Note that the
 *   openmrs base url (by default `/openmrs`) will be automatically
 *   prepended to the URL, so there is no need to include it.
 * @param fetchInit A [fetch init object](https://developer.mozilla.org/en-US/docs/Web/API/WindowOrWorkerGlobalScope/fetch#Syntax).
 *   Note that the `body` property does not need to be `JSON.stringify()`ed
 *   because openmrsFetch will do that for you.
 * @returns A [Promise](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise)
 *   that resolves with a [Response object](https://developer.mozilla.org/en-US/docs/Web/API/Response).
 *   Note that the openmrs version of the Response object has already
 *   downloaded the HTTP response body as json, and has an additional
 *   `data` property with the HTTP response json as a javascript object.
 *
 * @example
 * ```js
 * import { openmrsFetch } from '@openmrs/esm-api'
 * const abortController = new AbortController();
 * openmrsFetch(`${restBaseUrl}/session', {signal: abortController.signal})
 *   .then(response => {
 *     console.log(response.data.authenticated)
 *   })
 *   .catch(err => {
 *     console.error(err.status);
 *   })
 * abortController.abort();
 * openmrsFetch(`${restBaseUrl}/session', {
 *   method: 'POST',
 *   body: {
 *     username: 'hi',
 *     password: 'there',
 *   }
 * })
 * ```
 *
 * #### Cancellation
 *
 * To cancel a network request, use an
 * [AbortController](https://developer.mozilla.org/en-US/docs/Web/API/AbortController/abort).
 * It is best practice to cancel your network requests when the user
 * navigates away from a page while the request is pending request, to
 * free up memory and network resources and to prevent race conditions.
 *
 * @category API
 */
export function openmrsFetch<T = any>(path: string, fetchInit: FetchConfig = {}): Promise<FetchResponse<T>> {
  if (typeof path !== 'string') {
    throw Error("The first argument to @openmrs/api's openmrsFetch function must be a url string");
  }

  if (typeof fetchInit !== 'object') {
    throw Error("The second argument to @openmrs/api's openmrsFetch function must be a plain object.");
  }

  if (!window.openmrsBase) {
    throw Error(
      "@openmrs/api is running in a browser that doesn't have window.openmrsBase, which is provided by openmrs-module-spa's HTML file.",
    );
  }

  // Prefix the url with the openmrs spa base
  let url: string = makeUrl(path);

  // We're going to need some headers
  if (!fetchInit.headers) {
    fetchInit.headers = {};
  }

  // Automatically stringify javascript objects being sent in the
  // request body.
  if (isPlainObject(fetchInit.body)) {
    fetchInit.body = JSON.stringify(fetchInit.body);
  }

  // Add a request header to tell the server to respond with json,
  // since frontend code almost always wants json and the OpenMRS
  // server won't give you json unless you explicitly ask for it.
  // If a different Accept header is preferred, pass it into the fetchInit.
  // If no Accept header is desired, pass it in explicitly as null.
  if (typeof fetchInit.headers.Accept === 'undefined') {
    fetchInit.headers.Accept = 'application/json';
  }

  if (fetchInit.headers.Accept === null) {
    delete fetchInit.headers.Accept;
  }

  // This tells the OpenMRS REST API not to return a WWW-Authenticate
  // header. Returning that header is useful when using the API, but
  // not from a UI.
  let isRestRequest = false;
  let isFhirRequest = false;
  try {
    const requestUrl = new URL(url, window.location.href);
    isRestRequest = isUnderApiPath(requestUrl, restBaseUrl);
    isFhirRequest = isUnderApiPath(requestUrl, fhirBaseUrl);
  } catch {
    // Let native fetch reject malformed URLs instead of throwing synchronously here.
  }

  if (isRestRequest) {
    let hasAuthHeader = false;
    for (const [name, value] of Object.entries(fetchInit.headers)) {
      if (name.toLowerCase() === 'disable-www-authenticate') {
        if (value === undefined) {
          // Remove every casing so fetch cannot combine "undefined" with the default.
          delete fetchInit.headers[name];
        } else {
          hasAuthHeader = true;
        }
      }
    }
    if (!hasAuthHeader) {
      fetchInit.headers['Disable-WWW-Authenticate'] = 'true';
    }
  }

  // Covers both relative FHIR paths and absolute next-page links, which the server
  // returns without the _summary parameter of the first request. The server rejects
  // _summary combined with _elements, so requests with _elements are left alone.
  if (isFhirRequest) {
    const urlUrl = new URL(url, window.location.href);
    if (!urlUrl.searchParams.has('_summary') && !urlUrl.searchParams.has('_elements')) {
      urlUrl.searchParams.set('_summary', 'data');
      url = urlUrl.toString();
    }
  }

  // We capture the stacktrace before making the request, so that if an error occurs we can
  // log a full stacktrace that includes the code that made the request and handled the response
  // Otherwise, we could run into situations where the stacktrace doesn't even show which code
  // called @openmrs/api.
  const requestStacktrace = Error();

  return window.fetch(url, fetchInit as RequestInit).then(async (r) => {
    const response = r as FetchResponse<T>;
    const { redirectAuthFailure, followRedirects } = await getConfig<EsmApiConfigObject>('@openmrs/esm-api');

    if (response.ok) {
      // Backend modules can trigger SPA redirects by returning a `Location` header.
      // This is required because `fetch()` hides HTTP redirects from the application.

      // Session endpoint (2xx): Authentication challenge URLs (e.g. TOTP,2FA).
      // HTTP 204: Logout redirect URLs (e.g. Keycloak IdP logout). Refer: OA-41 #1231
      const location = response.headers.get('location');
      const shouldRedirect =
        followRedirects && location && (url === makeUrl(sessionEndpoint) || response.status === 204);

      if (shouldRedirect) {
        navigate({ to: location });
      }

      if (response.status === 204) {
        // HTTP 204 - No Content
        // We should not try to download the empty response as json. Instead,
        // we return null since there is no response body.
        response.data = null as unknown as T;
        return response;
      } else {
        // HTTP 200s - The request succeeded
        return response
          .clone()
          .text()
          .then((responseText) => {
            try {
              if (responseText) {
                response.data = JSON.parse(responseText);
              }
            } catch (err) {
              // Server didn't respond with json
            }
            return response;
          });
      }
    } else {
      // HTTP response status is not in 200s. Usually this will mean
      // either HTTP 400s (bad request from browser) or HTTP 500s (server error)
      // Our goal is to come up with best possible stacktrace and error message
      // to help developers understand the problem and debug

      // Redirect to given url when redirect on auth failure is enabled
      if (
        (url === makeUrl(sessionEndpoint) && response.status === 403) ||
        (redirectAuthFailure.enabled && redirectAuthFailure.errors.includes(response.status))
      ) {
        clearHistory();
        // by default, redirect to the url specified in the config.
        // If blank, use the location header from the response.
        // If that is also blank, use the default redirect url.
        const location = redirectAuthFailure.url || response.headers.get('location') || defaultRedirectAuthFailureUrl;
        navigate({ to: location });

        const rejectAuthFailures = fetchInit.rejectAuthFailure === true;
        if (!rejectAuthFailures) {
          return redirectAuthFailure.resolvePromise
            ? (Promise.resolve() as unknown as Promise<FetchResponse>)
            : new Promise<FetchResponse>(() => {});
        }
      }

      // Attempt to download a response body, if it has one
      return response
        .clone()
        .text()
        .then(
          (responseText) => {
            let responseBody = responseText;
            try {
              responseBody = JSON.parse(responseText);
            } catch (err) {
              // Server didn't respond with json, so just go with the response text string
            }

            // Make the fetch promise go into "rejected" status, with the best
            // possible stacktrace and error message.
            throw new OpenmrsFetchError(url, response, responseBody, requestStacktrace);
          },
          () => {
            // We weren't able to download a response body for this error.
            // Time to just give the best possible stacktrace and error message.
            throw new OpenmrsFetchError(url, response, null, requestStacktrace);
          },
        );
    }
  });
}

export class OpenmrsFetchError extends Error implements FetchError {
  constructor(url: string, response: Response, responseBody: ResponseBody | null, requestStacktrace: Error) {
    super();
    this.message = `Server responded with ${response.status} (${response.statusText}) for url ${url}. Check err.responseBody or network tab in dev tools for more info`;
    requestStacktrace.message = this.message;
    this.responseBody = responseBody;
    this.response = response;
    this.stack = `Stacktrace for outgoing request:\n${requestStacktrace.stack}\nStacktrace for incoming response:\n${this.stack}`;
  }
  response: Response;
  responseBody: string | FetchResponseJson | null;
}

export interface FetchConfig extends Omit<RequestInit, 'body' | 'headers'> {
  headers?: FetchHeaders;
  body?: FetchBody | string;
  /**
   * When `true`, a response that triggers the auth-failure redirect still navigates, but the
   * returned promise rejects with an `OpenmrsFetchError` instead of staying pending.
   */
  rejectAuthFailure?: boolean;
}

type ResponseBody = string | FetchResponseJson;

export interface FetchHeaders {
  [key: string]: string | null;
}

interface FetchBody {
  [key: string]: any;
}

export interface FetchResponseJson {
  [key: string]: any;
}

export interface FetchError {
  response: Response;
  responseBody: ResponseBody | null;
}
