import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PermissionsModule } from '../common/permissions/permissions.module';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { TransactionExtractor } from './transaction-extractor';
import { FakeTransactionExtractor } from './fake-transaction-extractor';

/** Funciones con IA (Paso 92): por ahora, el borrador de transacción. */
@Module({
  imports: [PrismaModule, PermissionsModule],
  controllers: [AiController],
  providers: [
    AiService,
    {
      // En el stack de Playwright (AI_FAKE_EXTRACTOR=1) se usa un Claude falso:
      // los tests de navegador no gastan créditos ni dependen de internet.
      provide: TransactionExtractor,
      useClass:
        process.env.AI_FAKE_EXTRACTOR === '1'
          ? FakeTransactionExtractor
          : TransactionExtractor,
    },
  ],
})
export class AiModule {}
