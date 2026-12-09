/** The URL parameter that holds the id of the chosen worklist. */
export const worklistParam = 'list';

/**
 * Sets the chosen worklist in `url`, leaving the rest of it, other parameters and hash included, exactly as it was.
 */
export function withWorklist(url: string, id: string) {
  const hashAt = url.indexOf('#');
  const hash = hashAt < 0 ? '' : url.slice(hashAt);
  const beforeHash = hashAt < 0 ? url : url.slice(0, hashAt);
  const queryAt = beforeHash.indexOf('?');
  const path = queryAt < 0 ? beforeHash : beforeHash.slice(0, queryAt);
  const query = queryAt < 0 ? '' : beforeHash.slice(queryAt + 1);
  const params = query.split('&').filter((param) => param && param.split('=')[0] !== worklistParam);
  params.push(`${worklistParam}=${encodeURIComponent(id)}`);
  return `${path}?${params.join('&')}${hash}`;
}
