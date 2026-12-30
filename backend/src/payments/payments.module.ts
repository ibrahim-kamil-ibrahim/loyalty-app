import { Global, Module } from '@nestjs/common';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import {
  defaultReceiptLinkVerifier,
  RECEIPT_LINK_VERIFIER,
} from './receipt-link-verifier.js';

@Global()
@Module({
  imports: [TenancyModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    { provide: RECEIPT_LINK_VERIFIER, useValue: defaultReceiptLinkVerifier },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
