import { initSentry } from "./sentry";
import { sentryOptions } from "./telemetry";

// Local runs stay out of the shared project unless they name an environment or DSN.
initSentry({
  dsn:
    process.env.SENTRY_DSN ||
    (process.env.SENTRY_ENVIRONMENT ? sentryOptions.dsn : undefined),
  environment: process.env.SENTRY_ENVIRONMENT || "development",
  release: process.env.SENTRY_RELEASE,
});
