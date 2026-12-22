import { appendFileSync, readFileSync } from 'node:fs';

const scenario = process.env.MATH_POP_REGISTRY_SCENARIO;
const tracePath = process.env.MATH_POP_REGISTRY_TRACE;
const bodyPath = process.env.MATH_POP_REGISTRY_BODY;
const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);

function record(event, details = {}) {
  appendFileSync(
    tracePath,
    JSON.stringify({
      event,
      url: null,
      timeoutMs: null,
      hasSignal: false,
      aborted: false,
      redirect: null,
      ...details,
    }) + '\n',
  );
}

record('preload-ready');

// Observe the production deadline, then use a real native abort without waiting ten seconds.
AbortSignal.timeout = function observedTimeout(timeoutMs) {
  record('timeout-created', { timeoutMs });
  return nativeTimeout(25);
};

function waitForAbort(signal, event) {
  if (!(signal instanceof AbortSignal)) {
    throw new TypeError('The remote request must supply an AbortSignal');
  }
  return new Promise((resolve, reject) => {
    // Native timeout signals do not keep Node alive; this bounded guard keeps the test observable.
    const guard = setTimeout(() => {
      record('fixture-deadline');
      reject(new Error('The request did not abort'));
    }, 500);
    function onAbort() {
      clearTimeout(guard);
      record(event, { aborted: signal.aborted });
      reject(signal.reason);
    }
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    // Only rejection is used: a successful fetch/body is supplied by another scenario.
    void resolve;
  });
}

function trackBody(response) {
  const nativeArrayBuffer = response.arrayBuffer.bind(response);
  response.arrayBuffer = async function observedArrayBuffer() {
    record('array-buffer');
    return await nativeArrayBuffer();
  };
  return response;
}

// Every fetch is intercepted in this child only; no scenario forwards to the network.
globalThis.fetch = async function registryFetch(input, options = {}) {
  let url = String(input);
  let signal = options.signal;
  let redirect = options.redirect;
  if (input instanceof Request) {
    url = input.url;
    signal ??= input.signal;
    redirect ??= input.redirect;
  }
  record('fetch', {
    url,
    hasSignal: signal instanceof AbortSignal,
    aborted: signal?.aborted ?? false,
    redirect: redirect ?? null,
  });
  if (scenario === 'http-error') {
    return new Response('Synthetic service unavailable', { status: 503 });
  }
  if (scenario === 'network-error') {
    throw new TypeError('Synthetic network failure');
  }
  if (scenario === 'request-timeout') {
    return await waitForAbort(signal, 'request-abort');
  }
  if (scenario === 'body-timeout') {
    const stream = new ReadableStream({
      start(controller) {
        // The rejected native signal is forwarded to the real Response body reader.
        waitForAbort(signal, 'body-abort').catch((error) => controller.error(error));
      },
    });
    return trackBody(new Response(stream));
  }
  if (scenario === 'success') {
    return trackBody(new Response(readFileSync(bodyPath)));
  }
  throw new Error('Unexpected network request in a no-network CLI scenario');
};
