declare const self: ServiceWorkerGlobalScope;

/** Narrow untrusted messages and manifest entries before inspecting individual keys. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/** Read the build marker emitted by Vite, including validated APP_BUILD_ID overrides. */
export function htmlBuildId(html: string): string | undefined {
  return html.match(/<meta\s+name=["']math-pop-build["']\s+content=["']([\w.-]{1,80})["']/)?.[1];
}

/** Strip parameters such as the response charset before comparing media types. */
export function mediaType(response: Response): string {
  return response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() ?? '';
}

/**
 * Check whether a response is suitable for the expected same-origin resource.
 *
 * @param url - Absolute manifest URL that determines the expected content type.
 * @param response - Cache lookup or network result. Body checks read a clone.
 * @returns Whether the resource passes its format checks, including the HTML build
 * marker or the web manifest's identity, launch settings and icon declarations.
 */
export async function isValidResource(
  url: string,
  response: Response | undefined,
): Promise<boolean> {
  if (!response?.ok || new URL(url).origin !== self.location.origin) {
    return false;
  }
  const path = new URL(url).pathname;
  const mime = mediaType(response);
  if (path.endsWith('.html')) {
    if (mime !== 'text/html') {
      return false;
    }
    return htmlBuildId(await response.clone().text()) === __BUILD_ID__;
  }
  if (path.endsWith('.js')) {
    return /^(application|text)\/(javascript|ecmascript)$/.test(mime);
  }
  if (path.endsWith('.css')) {
    return mime === 'text/css';
  }
  if (path.endsWith('.svg')) {
    return mime === 'image/svg+xml';
  }
  if (path.endsWith('.png')) {
    return mime === 'image/png';
  }
  if (path.endsWith('.webmanifest')) {
    if (!['application/manifest+json', 'application/json'].includes(mime)) {
      return false;
    }
    try {
      const manifest: unknown = await response.clone().json();
      if (
        !isRecord(manifest) ||
        manifest.name !== 'MATH-POP' ||
        manifest.id !== '/' ||
        manifest.start_url !== '/' ||
        manifest.scope !== '/' ||
        manifest.display !== 'standalone' ||
        !Array.isArray(manifest.icons)
      ) {
        return false;
      }
      const icons: readonly unknown[] = manifest.icons;
      return [192, 512].every((size) =>
        ['any', 'maskable'].every((purpose) =>
          icons.some((icon: unknown) => {
            if (
              !isRecord(icon) ||
              typeof icon.src !== 'string' ||
              icon.type !== 'image/png' ||
              icon.sizes !== `${size}x${size}` ||
              typeof icon.purpose !== 'string' ||
              !icon.purpose.split(/\s+/).includes(purpose)
            ) {
              return false;
            }
            const source = new URL(icon.src, self.registration.scope);
            return source.origin === self.location.origin && source.pathname.endsWith('.png');
          }),
        ),
      );
    } catch {
      return false;
    }
  }
  return false;
}
