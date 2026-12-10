import { Logger } from '@nestjs/common';
import type { PushMessage, PushProvider, PushSendResult } from './push.provider.js';

/**
 * Development provider: logs how many messages would go out, never their
 * content or tokens (no sensitive data in logs).
 */
export class ConsolePushProvider implements PushProvider {
  readonly name = 'console';
  private readonly logger = new Logger('ConsolePush');

  async send(messages: PushMessage[]): Promise<PushSendResult> {
    if (messages.length > 0) {
      this.logger.log(`[dev push] ${messages.length} message(s) not delivered (console provider).`);
    }
    return { invalidTokens: [] };
  }
}
