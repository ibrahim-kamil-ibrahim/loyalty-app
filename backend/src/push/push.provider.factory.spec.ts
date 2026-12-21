import type { ConfigService } from '@nestjs/config';
import { ConsolePushProvider } from './console-push.provider.js';
import { FirebasePushProvider } from './firebase-push.provider.js';
import { createPushProvider } from './push.provider.factory.js';

/** Stub ConfigService backed by a plain map (only `get` is used). */
function configWith(env: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string) => env[key],
  } as unknown as ConfigService;
}

const VALID_SERVICE_ACCOUNT = JSON.stringify({
  project_id: 'loyalty-pilot',
  client_email: 'fcm@loyalty-pilot.iam.gserviceaccount.com',
  private_key: '-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----',
});

describe('createPushProvider', () => {
  it('uses the console provider when no FCM configuration is present', () => {
    const provider = createPushProvider(configWith({}));

    expect(provider).toBeInstanceOf(ConsolePushProvider);
    expect(provider.name).toBe('console');
  });

  it('uses FCM when FCM_SERVICE_ACCOUNT_JSON holds a valid service account', () => {
    const provider = createPushProvider(
      configWith({ FCM_SERVICE_ACCOUNT_JSON: VALID_SERVICE_ACCOUNT }),
    );

    expect(provider).toBeInstanceOf(FirebasePushProvider);
    expect(provider.name).toBe('firebase');
  });

  it('uses FCM when only GOOGLE_APPLICATION_CREDENTIALS (a file path) is set', () => {
    const provider = createPushProvider(
      configWith({ GOOGLE_APPLICATION_CREDENTIALS: '/run/secrets/fcm.json' }),
    );

    expect(provider).toBeInstanceOf(FirebasePushProvider);
  });

  it('uses FCM when only FCM_PROJECT_ID is set (workload identity)', () => {
    const provider = createPushProvider(configWith({ FCM_PROJECT_ID: 'loyalty-pilot' }));

    expect(provider).toBeInstanceOf(FirebasePushProvider);
  });

  it('prefers the JSON string over the other credential styles', () => {
    const provider = createPushProvider(
      configWith({
        FCM_SERVICE_ACCOUNT_JSON: VALID_SERVICE_ACCOUNT,
        GOOGLE_APPLICATION_CREDENTIALS: '/run/secrets/fcm.json',
        FCM_PROJECT_ID: 'loyalty-pilot',
      }),
    );

    expect(provider).toBeInstanceOf(FirebasePushProvider);
  });

  it('falls back to the console provider for malformed JSON instead of crashing', () => {
    const provider = createPushProvider(configWith({ FCM_SERVICE_ACCOUNT_JSON: '{not json' }));

    expect(provider).toBeInstanceOf(ConsolePushProvider);
  });

  it('falls back to the console provider when the JSON is missing required fields', () => {
    const provider = createPushProvider(
      configWith({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ project_id: 'only-project' }) }),
    );

    expect(provider).toBeInstanceOf(ConsolePushProvider);
  });

  it('treats an empty string as "not configured"', () => {
    const provider = createPushProvider(
      configWith({ FCM_SERVICE_ACCOUNT_JSON: '', FCM_PROJECT_ID: '' }),
    );

    expect(provider).toBeInstanceOf(ConsolePushProvider);
  });
});
