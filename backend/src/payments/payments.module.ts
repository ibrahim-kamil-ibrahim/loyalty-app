import { Global, Module } from '@nestjs/common';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PaymentsController } from './payments.controller.js';
import { FsOrdersController } from './fs-orders.controller.js';
import { FsOrdersService } from './fs-orders.service.js';
import { PaymentEvidenceController } from './payment-evidence.controller.js';
import {
  defaultPaymentEvidenceOcr,
  PAYMENT_EVIDENCE_OCR,
} from './payment-evidence-ocr.js';
import { PaymentEvidenceService } from './payment-evidence.service.js';
import { PaymentsService } from './payments.service.js';
import { ReceiptVerificationController } from './receipt-verification.controller.js';
import { ReceiptVerificationService } from './receipt-verification.service.js';
import {
  defaultReceiptLinkVerifier,
  RECEIPT_LINK_VERIFIER,
} from './receipt-link-verifier.js';

@Global()
@Module({
  imports: [TenancyModule],
  controllers: [
    PaymentsController,
    FsOrdersController,
    PaymentEvidenceController,
    ReceiptVerificationController,
  ],
  providers: [
    PaymentsService,
    FsOrdersService,
    PaymentEvidenceService,
    ReceiptVerificationService,
    { provide: RECEIPT_LINK_VERIFIER, useValue: defaultReceiptLinkVerifier },
    { provide: PAYMENT_EVIDENCE_OCR, useValue: defaultPaymentEvidenceOcr },
  ],
  exports: [PaymentsService, FsOrdersService, PaymentEvidenceService, ReceiptVerificationService],
})
export class PaymentsModule {}
