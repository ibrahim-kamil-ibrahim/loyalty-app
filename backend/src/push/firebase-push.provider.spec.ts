import { FirebasePushProvider } from './firebase-push.provider.js';

// firebase-admin is a heavy native-ish dependency; mock the two entry points
// the provider uses so the spec runs without credentials or a network.
const { sendEach, initializeAppMock, getAppsMock, certMock, applicationDefaultMock } = vi.hoisted(
  () => ({
    sendEach: vi.fn(),
    initializeAppMock: vi.fn(() => ({ name: '[DEFAULT]' })),
    getAppsMock: vi.fn(() => [] as unknown[]),
    certMock: vi.fn((credential: unknown) => credential),
    applicationDefaultMock: vi.fn(() => ({ adc: true })),
  }),
);

vi.mock('firebase-admin/app', () => ({
  getApps: getAppsMock,
  initializeApp: initializeAppMock,
  cert: certMock,
  applicationDefault: applicationDefaultMock,
}));

vi.mock('firebase-admin/messaging', () => ({
  getMessaging: vi.fn(() => ({ sendEach })),
}));

const VALID_JSON = JSON.stringify({
  project_id: 'loyalty-pilot',
  client_email: 'fcm@loyalty-pilot.iam.gserviceaccount.com',
  private_key: '-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----',
});

const MESSAGE = { token: 'tok-1', title: 'Coins earned', body: '+30 coins' };

function response(error?: { code: string }): { error?: { code: string } } {
  return error ? { error } : {};
}

describe('FirebasePushProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAppsMock.mockReturnValue([]);
    sendEach.mockResolvedValue({ responses: [response()] });
  });

  it('initializes from the service-account JSON string and sends', async () => {
    const provider = new FirebasePushProvider(VALID_JSON);

    const result = await provider.send([MESSAGE]);

    expect(certMock).toHaveBeenCalledWith({
      projectId: 'loyalty-pilot',
      clientEmail: 'fcm@loyalty-pilot.iam.gserviceaccount.com',
      privateKey: '-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----',
    });
    expect(initializeAppMock).toHaveBeenCalledTimes(1);
    expect(sendEach).toHaveBeenCalledWith([
      {
        token: 'tok-1',
        notification: { title: 'Coins earned', body: '+30 coins' },
        data: undefined,
        android: { notification: { channelId: 'loyalty_updates' } },
      },
    ]);
    expect(result.invalidTokens).toEqual([]);
  });

  it('reuses the default app instead of initializing twice', async () => {
    getAppsMock.mockReturnValue([{ name: '[DEFAULT]' }]);

    const provider = new FirebasePushProvider(VALID_JSON);
    await provider.send([MESSAGE]);
    await provider.send([MESSAGE]);

    expect(initializeAppMock).not.toHaveBeenCalled();
    expect(sendEach).toHaveBeenCalledTimes(2);
  });

  it('uses applicationDefault when only a project id is given', async () => {
    const provider = new FirebasePushProvider(undefined, 'loyalty-pilot');

    await provider.send([MESSAGE]);

    expect(applicationDefaultMock).toHaveBeenCalledTimes(1);
    expect(certMock).not.toHaveBeenCalled();
  });

  it('returns dead tokens so the caller can prune them', async () => {
    sendEach.mockResolvedValue({
      responses: [
        response({ code: 'messaging/registration-token-not-registered' }),
        response(),
        response({ code: 'messaging/invalid-registration-token' }),
        response({ code: 'messaging/invalid-argument' }),
      ],
    });

    const provider = new FirebasePushProvider(VALID_JSON);
    const result = await provider.send([
      MESSAGE,
      { ...MESSAGE, token: 'tok-2' },
      { ...MESSAGE, token: 'tok-3' },
      { ...MESSAGE, token: 'tok-4' },
    ]);

    expect(result.invalidTokens).toEqual(['tok-1', 'tok-3', 'tok-4']);
  });

  it('does not treat transient FCM errors as dead tokens', async () => {
    sendEach.mockResolvedValue({
      responses: [response({ code: 'messaging/server-unavailable' })],
    });

    const provider = new FirebasePushProvider(VALID_JSON);
    const result = await provider.send([MESSAGE]);

    expect(result.invalidTokens).toEqual([]);
  });

  it('splits batches larger than the 500-token FCM cap', async () => {
    sendEach.mockResolvedValue({ responses: [] });

    const provider = new FirebasePushProvider(VALID_JSON);
    const messages = Array.from({ length: 501 }, (_, i) => ({ ...MESSAGE, token: `t${i}` }));

    await provider.send(messages);

    expect(sendEach).toHaveBeenCalledTimes(2);
    expect(sendEach.mock.calls[0][0]).toHaveLength(500);
    expect(sendEach.mock.calls[1][0]).toHaveLength(1);
  });

  it('sends nothing (and never initializes) for an empty list', async () => {
    const provider = new FirebasePushProvider(VALID_JSON);

    const result = await provider.send([]);

    expect(result.invalidTokens).toEqual([]);
    expect(sendEach).not.toHaveBeenCalled();
    expect(initializeAppMock).not.toHaveBeenCalled();
  });

  it('propagates a send failure so PushService can log and swallow it', async () => {
    sendEach.mockRejectedValue(new Error('network down'));

    const provider = new FirebasePushProvider(VALID_JSON);

    await expect(provider.send([MESSAGE])).rejects.toThrow('network down');
  });
});
