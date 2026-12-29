type ConnectionAddress = { id: string; baseUrl: string };

function serviceAddress(value: string) {
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return undefined;
    // URL normalizes the host and default port; the service path remains case-sensitive.
    return url.toString().replace(/\/+$/, '');
  } catch { return undefined; }
}

/** Suggestions only. URL equality says nothing about credentials or account headers. */
export function suspectedProviderDuplicates<T extends ConnectionAddress>(providers: T[], candidate: ConnectionAddress): T[] {
  const address = serviceAddress(candidate.baseUrl);
  return address ? providers.filter(provider => provider.id !== candidate.id && serviceAddress(provider.baseUrl) === address) : [];
}
