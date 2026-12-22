declare const self: ServiceWorkerGlobalScope;

type UpdateResult = { ok: true } | { ok: false; reason: 'invalid-client' | 'other-tab' };

/**
 * Request activation only for a single in-scope window, counting uncontrolled windows too.
 *
 * @param source - Message sender to resolve again against the current client list.
 * @returns Acknowledgement of the activation request or the reason it was refused.
 */
export async function applyUpdate(source: ExtendableMessageEvent['source']): Promise<UpdateResult> {
  if (!source || !('type' in source) || source.type !== 'window' || !('id' in source)) {
    return { ok: false, reason: 'invalid-client' };
  }
  const requester = await self.clients.get(source.id);
  if (
    !requester ||
    requester.type !== 'window' ||
    !requester.url.startsWith(self.registration.scope)
  ) {
    return { ok: false, reason: 'invalid-client' };
  }
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (
    windows.some(
      (client) => client.id !== requester.id && client.url.startsWith(self.registration.scope),
    )
  ) {
    return { ok: false, reason: 'other-tab' };
  }
  await self.skipWaiting();
  return { ok: true };
}
