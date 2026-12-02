import * as Sentry from '@sentry/react';

let sentryEnabled = false;

/**
 * Initialize Sentry error and browser performance monitoring when VITE_SENTRY_DSN is set.
 * Remains a safe no-op in local/CI environments without a DSN.
 */
export function initSentry() {
  const dsn = typeof import.meta !== 'undefined' ? (import.meta.env?.VITE_SENTRY_DSN || '').trim() : '';
  if (!dsn || sentryEnabled) return false;

  Sentry.init({
    dsn,
    environment: import.meta.env?.MODE || 'production',
    release: (import.meta.env?.VITE_SENTRY_RELEASE || '').trim() || undefined,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: import.meta.env?.PROD ? 0.1 : 1.0,
    sendDefaultPii: false,
  });

  sentryEnabled = true;
  return true;
}

/**
 * Report React ErrorBoundary errors to Sentry when initialized.
 */
export function reportReactError(error, errorInfo) {
  if (!sentryEnabled) return undefined;
  return Sentry.captureReactException(error, errorInfo || {});
}

export { Sentry };
