import type { PrismaService } from '../prisma/prisma.service.js';
import type { SmsService } from '../sms/sms.service.js';
import type { PushProvider } from './push.provider.js';
import { PushService } from './push.service.js';

function makeService(options: {
  devices?: { token: string }[];
  invalidTokens?: string[];
  smsNotify?: ReturnType<typeof vi.fn>;
}) {
  const findMany = vi.fn().mockResolvedValue(options.devices ?? []);
  const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
  const send = vi.fn().mockResolvedValue({
    invalidTokens: options.invalidTokens ?? [],
  });
  const smsNotify = options.smsNotify ?? vi.fn().mockResolvedValue(undefined);

  const service = new PushService(
    { deviceToken: { findMany, deleteMany } } as unknown as PrismaService,
    { name: 'test', send } as unknown as PushProvider,
    { notifyUsers: smsNotify } as unknown as SmsService,
  );

  return { service, findMany, deleteMany, send, smsNotify };
}

describe('PushService', () => {
  it('mirrors the notification over SMS even when there are no device tokens', async () => {
    const { service, smsNotify, send } = makeService({ devices: [] });

    await service.notifyUsers(['customer-1'], {
      title: 'Coins earned',
      body: '+30 coins',
    });

    expect(smsNotify).toHaveBeenCalledWith(['customer-1'], {
      title: 'Coins earned',
      body: '+30 coins',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends push to devices, prunes dead tokens and still mirrors over SMS', async () => {
    const { service, smsNotify, send, deleteMany } = makeService({
      devices: [{ token: 'tok-1' }, { token: 'tok-2' }],
      invalidTokens: ['tok-2'],
    });

    await service.notifyUsers(['customer-1'], {
      title: 'Redemption successful',
      body: 'Breakfast: -5 coins',
    });

    expect(send).toHaveBeenCalledWith([
      {
        token: 'tok-1',
        title: 'Redemption successful',
        body: 'Breakfast: -5 coins',
      },
      {
        token: 'tok-2',
        title: 'Redemption successful',
        body: 'Breakfast: -5 coins',
      },
    ]);
    expect(deleteMany).toHaveBeenCalledWith({ where: { token: { in: ['tok-2'] } } });
    expect(smsNotify).toHaveBeenCalledTimes(1);
  });

  it('suppresses the SMS mirror when sms is false but still sends push', async () => {
    const { service, smsNotify, send } = makeService({ devices: [{ token: 'tok-1' }] });

    await service.notifyUsers(['customer-1'], {
      title: 'Coins earned',
      body: '+30 coins',
      sms: false,
    });

    expect(smsNotify).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends a custom SMS template verbatim when sms is a string', async () => {
    const { service, smsNotify } = makeService({ devices: [] });

    await service.notifyUsers(['customer-1'], {
      title: 'Payment reward received',
      body: '+30 coins from Telebirr.',
      sms: 'WAFA: +30 coins from Telebirr. Balance: 50.',
    });

    expect(smsNotify).toHaveBeenCalledWith(['customer-1'], {
      text: 'WAFA: +30 coins from Telebirr. Balance: 50.',
    });
  });

  it('does not throw when push delivery fails', async () => {
    const { service, send, smsNotify } = makeService({ devices: [{ token: 'tok-1' }] });
    send.mockRejectedValue(new Error('FCM down'));

    await expect(
      service.notifyUsers(['customer-1'], { title: 't', body: 'b' }),
    ).resolves.toBeUndefined();
    expect(smsNotify).toHaveBeenCalledTimes(1);
  });
});
